// Pruebas de interfaz con Supabase simulado (sin red): acceso por rol,
// navegación, flujos de productos, recetas, clientes y precios, y capturas.
//
// Uso: npm run test:ui   (compila con variables de prueba y ejecuta)
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { archivoXml, archivoZip, cufeDePrueba, xmlFactura } from './factura-de-prueba.mjs'
import { CLAVE, simularSupabase } from './supabase-simulado.mjs'

const requerir = createRequire(import.meta.url)
const { chromium, devices } = requerir('playwright')
const { AxeBuilder } = requerir('@axe-core/playwright')

const PUERTO = 4179
const BASE = `http://localhost:${PUERTO}`
const CAPTURAS = process.env.CAPTURAS ?? 'docs/capturas'
mkdirSync(CAPTURAS, { recursive: true })

// ---------------------------------------------------------------------------
let fallos = 0
async function verificar(descripcion, fn) {
  try {
    await fn()
    console.log(`ok  ${descripcion}`)
  } catch (e) {
    fallos++
    console.log(`FALLO  ${descripcion}\n      ${String(e.message).split('\n')[0]}`)
  }
}
const visible = (p, texto, opciones = {}) => p.getByText(texto, opciones).first().waitFor({ timeout: 5000 })
const noVisible = async (p, texto) => {
  if (await p.getByText(texto).filter({ visible: true }).count()) throw new Error(`se ve "${texto}"`)
}
// Registrar compra va en tres pasos (proveedor, lo comprado, pago): se pasa de uno a otro como lo haría una persona.
async function pasoCompra(p, n) {
  await p.getByRole('navigation', { name: 'Pasos de la compra' }).getByRole('button', { name: new RegExp(`Paso ${n}:`) }).click()
  await p.locator('nav[aria-label="Pasos de la compra"] [aria-current="step"]').filter({ hasText: `Paso ${n}:` }).waitFor({ timeout: 5000 })
}
async function revisarCompra(p) {
  await pasoCompra(p, 3)
  await p.getByRole('button', { name: 'Revisar' }).click()
}
/** Fecha de negocio (Bogotá) de hace n días, como AAAA-MM-DD. */
const haceDias = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() - n * 86_400_000))
async function esperar(condicion, ms = 10000) {
  const limite = Date.now() + ms
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('no pasó a tiempo')
    await new Promise((r) => setTimeout(r, 100))
  }
}
const nbsp = (s) => s.replace(/ /g, ' ')

/** Captura sin los avisos flotantes encima. */
async function capturaLimpia(p, opciones) {
  const ocultar = (valor) => p.locator('[data-sonner-toaster]').evaluateAll((nodos, v) => nodos.forEach((n) => { n.style.visibility = v }), valor)
  await ocultar('hidden')
  await p.screenshot(opciones)
  await ocultar('')
}

async function ingresar(p, correo, clave = CLAVE) {
  await p.goto(`${BASE}/ingresar`)
  await p.getByLabel('Correo').fill(correo)
  await p.getByLabel('Contraseña', { exact: true }).fill(clave)
  await p.getByRole('button', { name: 'Ingresar' }).click()
}

/**
 * Un mes de libros ya contabilizados, para probar el cierre y los estados:
 * aporte, compra de un equipo, compra de insumos a crédito, ventas, costo y un gasto.
 * Utilidad 1.750.000; activo 9.250.000 = pasivo 1.500.000 + patrimonio 7.750.000.
 */
function sembrarLibros(db, fecha) {
  const [anio, mes] = fecha.split('-').map(Number)
  const cuenta = (codigo) => db.cuentas_contables.find((c) => c.codigo === codigo).id
  const periodo = { id: db.periodos_contables.length + 1, anio, mes, estado: 'abierto', cerrado_en: null }
  db.periodos_contables.push(periodo)
  db.ajustes_contables[0].fecha_inicio_contable = `${anio}-01-01`
  const asentar = (tipo, descripcion, debito, credito, valor) => {
    const consecutivo = db.tipos_comprobante.find((t) => t.codigo === tipo)
    consecutivo.ultimo_numero += 1
    const id = db.comprobantes.length + 1
    db.comprobantes.push({ id, tipo, numero: consecutivo.ultimo_numero, fecha, periodo_id: periodo.id, descripcion, evento: null, origen_tabla: null,
      origen_id: null, reversa_de: null, client_uuid: null, creado_en: `${fecha}T15:00:00Z` })
    ;[[debito, valor, 0], [credito, 0, valor]].forEach(([codigo, d, c], i) => db.comprobante_lineas.push({
      id: db.comprobante_lineas.length + 1, comprobante_id: id, orden: i + 1, cuenta_id: cuenta(codigo), tercero_id: null, debito: d, credito: c, detalle: null }))
  }
  asentar('RC', 'Aporte de capital', '111005', '310505', 6_000_000)
  asentar('CO', 'Compra de un congelador', '152005', '111005', 2_400_000)
  asentar('CO', 'Compra de insumos a crédito', '140505', '220505', 1_500_000)
  asentar('VE', 'Ventas del mes', '111005', '412001', 3_200_000)
  asentar('IN', 'Costo de lo vendido', '612001', '140505', 1_100_000)
  asentar('CE', 'Servicios del mes', '513595', '111005', 350_000)
}

/**
 * Movimientos del banco (111005) ya contabilizados, para probar la conciliación:
 * [tipo, fecha, descripción, cuenta del otro lado, valor (+ entra al banco, − sale)].
 */
function sembrarBanco(db, movimientos) {
  const cuenta = (codigo) => db.cuentas_contables.find((c) => c.codigo === codigo).id
  for (const [tipo, fecha, descripcion, contra, valor] of movimientos) {
    const [anio, mes] = fecha.split('-').map(Number)
    let periodo = db.periodos_contables.find((x) => x.anio === anio && x.mes === mes)
    if (!periodo) {
      periodo = { id: db.periodos_contables.length + 1, anio, mes, estado: 'abierto', cerrado_en: null }
      db.periodos_contables.push(periodo)
    }
    const consecutivo = db.tipos_comprobante.find((t) => t.codigo === tipo)
    consecutivo.ultimo_numero += 1
    const id = db.comprobantes.length + 1
    db.comprobantes.push({ id, tipo, numero: consecutivo.ultimo_numero, fecha, periodo_id: periodo.id, descripcion, evento: null, origen_tabla: null,
      origen_id: null, reversa_de: null, client_uuid: null, creado_en: `${fecha}T15:00:00Z` })
    const lados = valor > 0 ? ['111005', contra] : [contra, '111005']
    lados.forEach((codigo, i) => db.comprobante_lineas.push({ id: db.comprobante_lineas.length + 1, comprobante_id: id, orden: i + 1,
      cuenta_id: cuenta(codigo), tercero_id: null, debito: i === 0 ? Math.abs(valor) : 0, credito: i === 1 ? Math.abs(valor) : 0, detalle: null }))
  }
}
/** El mes pasado completo (siempre en el pasado): día → AAAA-MM-DD, su último día y cómo lo escribe el banco. */
function mesPasado() {
  const [a, m] = haceDias(0).split('-').map(Number)
  const anio = m === 1 ? a - 1 : a
  const mes = m === 1 ? 12 : m - 1
  const dia = (d) => `${anio}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return { anio, mes, dia, fin: dia(new Date(Date.UTC(anio, mes, 0)).getUTCDate()), dmy: (iso) => iso.split('-').reverse().join('/') }
}
const archivoCsv = (nombre, renglones) => ({ name: nombre, mimeType: 'text/csv', buffer: Buffer.from(renglones.join('\r\n'), 'utf8') })

/** ui:a11y-01: solo las violaciones serias o críticas de WCAG 2.1 A/AA rompen la prueba. */
async function revisarAxe(p, pantalla) {
  await p.waitForTimeout(700)
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const graves = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  if (graves.length) {
    throw new Error(`${pantalla}: ${graves.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`).join('; ')}`)
  }
}

async function nuevoContexto(navegador, opciones) {
  const contexto = await navegador.newContext(opciones)
  const simulado = await simularSupabase(contexto)
  const p = await contexto.newPage()
  return { contexto, p, ...simulado }
}

// ---------------------------------------------------------------------------
const servidor = spawn('node_modules/.bin/vite', ['preview', '--port', String(PUERTO), '--strictPort', '--outDir', 'dist-prueba'], {
  stdio: 'pipe',
})
await new Promise((ok, mal) => {
  servidor.stdout.on('data', (d) => d.toString().includes(String(PUERTO)) && ok())
  servidor.on('exit', (c) => mal(new Error(`vite preview terminó (${c})`)))
  setTimeout(() => mal(new Error('vite preview no arrancó')), 20000)
})

const navegador = await chromium.launch()
const movil = { ...devices['Pixel 7'], locale: 'es-CO', timezoneId: 'America/Bogota', serviceWorkers: 'block' }
const escritorio = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, locale: 'es-CO', timezoneId: 'America/Bogota', serviceWorkers: 'block' }

try {
  // =========================================================================
  // Fase 0: acceso y navegación
  // =========================================================================
  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await verificar('sin sesión, la app lleva a Ingresar', async () => {
      await p.goto(`${BASE}/pedidos`)
      await p.waitForURL(/\/ingresar\?volver=%2Fpedidos/)
    })
    await p.screenshot({ path: `${CAPTURAS}/01-ingresar-movil.png` })
    await verificar('valida el formulario en español', async () => {
      await p.getByRole('button', { name: 'Ingresar' }).click()
      await visible(p, 'Escribe tu correo.')
      await visible(p, 'Escribe tu contraseña.')
    })
    await verificar('credenciales malas muestran mensaje claro', async () => {
      await ingresar(p, 'admin@monet.test', 'mala')
      await visible(p, 'Correo o contraseña incorrectos.')
    })
    await verificar('/restablecer sin enlace válido lo explica', async () => {
      await p.goto(`${BASE}/restablecer`)
      await visible(p, 'El enlace no es válido')
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'admin@monet.test')
    await verificar('admin entra al inicio con su nombre', async () => {
      await p.waitForURL(`${BASE}/`)
      await p.getByRole('heading', { name: /Dueña/ }).waitFor({ timeout: 5000 })
    })
    await verificar('inicio muestra los datos por confirmar (19, 2, 1)', async () => {
      await visible(p, 'Datos por confirmar')
      for (const n of ['19', '2', '1']) await p.getByText(n, { exact: true }).waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/02-inicio-admin-movil.png`, fullPage: true })
    await verificar('barra inferior: Inicio, Pedidos, Inventario, Finanzas y Más', async () => {
      const barra = p.getByRole('navigation', { name: 'Secciones' }).last()
      for (const t of ['Inicio', 'Pedidos', 'Inventario', 'Finanzas', 'Más']) await barra.getByText(t, { exact: true }).waitFor()
    })
    await verificar('"Más" abre el resto de secciones', async () => {
      await p.getByRole('button', { name: 'Más' }).click()
      for (const t of ['Ferias', 'Productos y recetas', 'Clientes y precios', 'Informes', 'Ajustes', 'Mi cuenta']) {
        await p.getByRole('link', { name: t }).waitFor()
      }
      await p.waitForTimeout(600)
      await p.screenshot({ path: `${CAPTURAS}/03-menu-mas-movil.png` })
      await p.keyboard.press('Escape')
    })
    await verificar('sin conexión, el indicador lo muestra', async () => {
      await contexto.setOffline(true)
      await p.getByRole('status').filter({ hasText: 'Sin conexión' }).waitFor()
      await contexto.setOffline(false)
      await p.getByRole('status').filter({ hasText: 'Guardado' }).waitFor()
    })
    await verificar('cerrar sesión vuelve a Ingresar', async () => {
      await p.goto(`${BASE}/cuenta`)
      await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
      await p.waitForURL(/\/ingresar/)
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'feria@monet.test')
    await verificar('operador de ferias: sin costos ni secciones ajenas', async () => {
      await p.getByRole('heading', { name: /Laura/ }).waitFor({ timeout: 5000 })
      await noVisible(p, 'Datos por confirmar')
      const barra = p.getByRole('navigation', { name: 'Secciones' }).last()
      await barra.getByText('Ferias', { exact: true }).waitFor()
      for (const t of ['Pedidos', 'Finanzas', 'Inventario']) {
        if (await barra.getByText(t, { exact: true }).count()) throw new Error(`ve ${t}`)
      }
      await p.goto(`${BASE}/productos`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'pargo@monet.test')
    await verificar('mayorista llega a su portal y ve su precio', async () => {
      await p.waitForURL(`${BASE}/portal`)
      const barra = p.getByRole('navigation', { name: 'Secciones' }).last()
      for (const t of ['Pedidos', 'Pedir', 'Precios', 'Más']) await barra.getByText(t, { exact: true }).waitFor()
      await p.goto(`${BASE}/portal/precios`)
      await visible(p, 'Cualquier cantidad')
      await p.getByText(/\$\s?5\.000/).waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/05-precios-mayorista-movil.png` })
    await verificar('mayorista no entra a clientes ni productos por URL', async () => {
      await p.goto(`${BASE}/clientes/1`)
      await visible(p, 'No tienes acceso a esta sección')
      await p.goto(`${BASE}/productos/1`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'nuevo@monet.test')
    await verificar('cuenta sin activar ve un aviso y no la app', async () => {
      await visible(p, 'Tu cuenta no está activa')
      if (await p.getByRole('navigation', { name: 'Secciones' }).count()) throw new Error('ve la navegación')
    })
    await contexto.close()
  }

  // =========================================================================
  // Fase 1: productos, recetas e insumos
  // =========================================================================
  {
    const { contexto, p, escrituras } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('productos sin confirmar no muestran costo ni margen', async () => {
      await p.goto(`${BASE}/productos`)
      await visible(p, 'Envuelto')
      await visible(p, 'Faltan 12 datos para calcular costo y margen.')
      await visible(p, 'Faltan 7 datos para calcular costo y margen.')
      await noVisible(p, 'Costo por unidad')
    })
    await p.screenshot({ path: `${CAPTURAS}/06-productos-movil.png` })

    await verificar('detalle del Envuelto: 12 valores sin confirmar y margen sin calcular', async () => {
      await p.getByRole('link', { name: /Envuelto/ }).click()
      await visible(p, '12 valores sin confirmar')
      await visible(p, 'Margen sin calcular')
    })

    await verificar('confirmar muestra la hipótesis y la pista de los $800', async () => {
      await p.getByRole('button', { name: 'Confirmar valores' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText(/El costo quedaría en \$\s?2\.246,67/).waitFor()
      await dialogo.getByText(/lo mismo que la dueña estima ahorrar/).waitFor()
      if (!(await dialogo.getByRole('radio', { name: /Son por tanda/ }).isDisabled())) {
        throw new Error('"por tanda" debería estar deshabilitado sin rendimiento')
      }
    })
    await p.waitForTimeout(300)
    await p.screenshot({ path: `${CAPTURAS}/07-confirmar-valores-movil.png` })

    await verificar('al confirmar por helado: costo completo $2.246,67', async () => {
      await p.getByRole('alertdialog').getByRole('button', { name: 'Confirmar 12 valores' }).click()
      await visible(p, '12 valores confirmados como por helado.')
      await visible(p, 'Costo completo')
      await p.getByText(/^\$\s?2\.246,67$/).first().waitFor()
      const rpc = escrituras.find((e) => e.tabla === 'confirmar_base_receta')
      if (rpc?.cuerpo.p_base !== 'por_helado' || rpc.cuerpo.p_receta_id !== 1) throw new Error(JSON.stringify(rpc))
    })
    await verificar('margen en feria: $5.753 (72 %)', async () => {
      const texto = nbsp(await p.getByText(/Margen \$\s?5\.753/).first().innerText())
      if (!texto.includes('72')) throw new Error(texto)
    })
    await verificar('si la dueña hace los procesos, el costo baja $800', async () => {
      await p.getByLabel('La dueña hace los procesos delegables').click()
      await p.getByText(/^\$\s?1\.446,67$/).first().waitFor()
      await visible(p, /el costo baja \$\s?800/)
    })
    await p.screenshot({ path: `${CAPTURAS}/08-envuelto-confirmado-movil.png`, fullPage: true })

    await verificar('editar una línea envía el valor nuevo', async () => {
      await p.getByRole('button', { name: /^Editar Leche\b/ }).click()
      await p.getByLabel('Valor por helado').fill('35')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Línea guardada.')
      const patch = escrituras.findLast((e) => e.tabla === 'receta_lineas' && e.metodo === 'PATCH')
      if (patch?.cuerpo.valor_registrado !== 35 || patch.params.id !== 'eq.4') throw new Error(JSON.stringify(patch))
      await p.getByLabel('La dueña hace los procesos delegables').click()
      await p.getByText(/^\$\s?2\.251,67$/).first().waitFor()
    })
    await verificar('quitar una línea se puede deshacer', async () => {
      await p.getByRole('button', { name: /^Editar Cuerda\b/ }).click()
      await p.getByRole('button', { name: 'Quitar de la receta' }).click()
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
      await visible(p, 'Cuerda se quitó de la receta.')
      if (!escrituras.some((e) => e.tabla === 'receta_lineas' && e.metodo === 'DELETE')) throw new Error('no la quitó')
      await p.getByRole('button', { name: 'Deshacer' }).click()
      await esperar(() => escrituras.some((e) => e.tabla === 'receta_lineas' && e.metodo === 'POST' && e.cuerpo?.insumo_id !== undefined))
      await visible(p, 'Cuerda volvió a la receta.')
      await p.getByRole('button', { name: /^Editar Cuerda\b/ }).waitFor()
    })
    await verificar('rendimiento: se guarda y se muestra', async () => {
      await p.getByRole('button', { name: 'Rendimiento' }).click()
      await p.getByLabel('¿Cuántas unidades salen de una tanda?').fill('40')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, '40 unidades por tanda')
    })

    await verificar('Quesadillo confirmado sigue siendo aproximado (≈)', async () => {
      await p.goto(`${BASE}/productos/2`)
      await p.getByRole('button', { name: 'Confirmar valores' }).click()
      await p.getByRole('alertdialog').getByText(/seguirán siendo aproximados/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Confirmar 7 valores' }).click()
      await visible(p, 'Costo aproximado')
      await p.getByText(/≈\s?\$\s?1\.788/).first().waitFor()
    })

    await verificar('insumos: avisa los que no tienen unidad y guarda costo de compra', async () => {
      await p.goto(`${BASE}/productos?vista=insumos`)
      await visible(p, '16 insumos sin unidad')
      await p.getByRole('button', { name: /^Arequipe/ }).click()
      await p.getByLabel('Unidad de inventario').click()
      await p.getByRole('listbox').getByRole('option', { name: 'gramos', exact: true }).click()
      await p.getByLabel('Costo por gramo').fill('12')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Insumo guardado.')
      await p.getByText(/\$\s?12 \/ gramo/).waitFor()
      const costo = escrituras.find((e) => e.tabla === 'insumo_costos')
      if (costo?.cuerpo.costo_unitario !== 12) throw new Error(JSON.stringify(costo))
    })
    await p.screenshot({ path: `${CAPTURAS}/09-insumos-movil.png` })

    await verificar('crear producto lleva a su receta vacía', async () => {
      await p.goto(`${BASE}/productos`)
      await p.getByRole('button', { name: 'Nuevo producto' }).click()
      await p.getByLabel('Nombre').fill('Paleta de mora')
      await p.getByRole('button', { name: 'Crear producto' }).click()
      await p.waitForURL(/\/productos\/3$/)
      await visible(p, 'Esta receta aún no tiene insumos.')
    })
    await contexto.close()
  }

  // =========================================================================
  // Fase 1: clientes y precios
  // =========================================================================
  {
    const { contexto, p, escrituras } = await nuevoContexto(navegador, escritorio)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await p.screenshot({ path: `${CAPTURAS}/04-inicio-admin-escritorio.png` })

    await verificar('clientes: lista con precios y búsqueda sin tildes', async () => {
      await p.goto(`${BASE}/clientes`)
      await visible(p, 'Los Arrayanes')
      await p.getByRole('link', { name: /Los Arrayanes/ }).getByText('2 precios').waitFor()
      await p.getByLabel('Buscar cliente').fill('jeronimo')
      await visible(p, 'Jerónimo')
      await noVisible(p, 'Los Arrayanes')
    })
    await verificar('ficha de Los Arrayanes: tramos, simulador y notas internas', async () => {
      await p.goto(`${BASE}/clientes/3`)
      await visible(p, 'Los Arrayanes · de 20 a 50 unidades')
      await visible(p, 'Sin precio acordado para esa cantidad')
      await p.getByLabel('Unidades').fill('30')
      await p.getByText(/total \$\s?180\.000/).waitFor()
      await visible(p, 'Menos de 20: sin precio acordado.')
    })
    await verificar('agregar nota interna', async () => {
      await p.getByLabel('Nueva nota interna').fill('Paga a 15 días.')
      await p.getByRole('button', { name: 'Agregar nota' }).click()
      await visible(p, 'Nota guardada.')
      await visible(p, 'Paga a 15 días.')
    })
    await p.screenshot({ path: `${CAPTURAS}/10-cliente-escritorio.png` })

    await verificar('regla pendiente: explica la duda y no deja aplicarla sola', async () => {
      await p.goto(`${BASE}/clientes?vista=precios`)
      await visible(p, 'Por confirmar')
      await p.getByRole('button', { name: /Mínimo 30 helados semanales/ }).click()
      await visible(p, /No está claro a qué precio ni a qué cliente/)
      if (!(await p.getByLabel('Aplicar automáticamente en los pedidos').isDisabled())) throw new Error('el interruptor está activo')
      await p.keyboard.press('Escape')
    })
    await verificar('una regla que se cruza con otra muestra aviso', async () => {
      await p.goto(`${BASE}/clientes/4`)
      await p.getByRole('button', { name: 'Regla' }).click()
      await p.getByLabel('Nombre').fill('Jerónimo · promoción')
      await p.getByLabel('Precio por unidad').fill('5000')
      await visible(p, /se cruza con: Jerónimo · cualquier cantidad/)
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Regla de precio creada.')
      const post = escrituras.find((e) => e.tabla === 'reglas_precio' && e.metodo === 'POST')
      if (post?.cuerpo.cliente_id !== 4 || post.cuerpo.canal !== 'mayorista' || post.cuerpo.precio_unitario !== 5000) {
        throw new Error(JSON.stringify(post))
      }
    })
    await verificar('crear cliente lleva a su ficha', async () => {
      await p.goto(`${BASE}/clientes`)
      await p.getByRole('button', { name: 'Nuevo cliente' }).click()
      await p.getByLabel('Nombre del negocio o cliente').fill('Hotel Llanero')
      await p.getByLabel('Teléfono / WhatsApp').fill('310 555 0000')
      await p.getByRole('button', { name: 'Crear cliente' }).click()
      await p.waitForURL(/\/clientes\/5$/)
      await visible(p, 'Sin precio acordado: cada pedido necesitará precio manual.')
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'ventas@monet.test')
    await verificar('operador de pedidos ve clientes sin editar ni notas internas', async () => {
      await p.getByRole('heading', { name: /Andrés/ }).waitFor({ timeout: 5000 })
      await p.goto(`${BASE}/clientes`)
      await visible(p, 'Restaurante Pargo Rojo')
      await noVisible(p, 'Nuevo cliente')
      await p.goto(`${BASE}/clientes/1`)
      await visible(p, 'Pargo Rojo · cualquier cantidad')
      await noVisible(p, 'Notas internas')
      if (await p.getByRole('button', { name: 'Editar' }).count()) throw new Error('ve Editar')
      await p.goto(`${BASE}/productos`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await contexto.close()
  }
  // =========================================================================
  // Fase 2: pedidos internos
  // =========================================================================
  {
    const contexto = await navegador.newContext({ ...movil, permissions: ['clipboard-read', 'clipboard-write'] })
    const { escrituras } = await simularSupabase(contexto)
    const p = await contexto.newPage()
    await ingresar(p, 'ventas@monet.test')
    await p.getByRole('heading', { name: /Andrés/ }).waitFor({ timeout: 5000 })

    await verificar('pedidos vacío invita a crear el primero', async () => {
      await p.goto(`${BASE}/pedidos`)
      await visible(p, 'Aún no hay pedidos')
    })
    await verificar('nuevo pedido: precio acordado, precio manual y total', async () => {
      await p.getByRole('link', { name: 'Nuevo pedido' }).click()
      await p.getByLabel('Cliente', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Los Arrayanes' }).click()
      await p.getByLabel('Unidades de Envuelto · Unidad').fill('10')
      await visible(p, 'Sin precio acordado')
      await p.getByRole('button', { name: 'Escribir precio' }).click()
      await p.getByLabel('Precio manual de Envuelto · Unidad').fill('6500')
      await p.getByLabel('Unidades de Quesadillo · Unidad').fill('30')
      await p.getByText(/\$\s?6\.000 c\/u/).waitFor()
      await p.getByText(/^\$\s?245\.000/).first().waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/11-nuevo-pedido-movil.png` })
    await verificar('revisar y crear el pedido envía solo el precio manual', async () => {
      await p.getByLabel('Nota interna (opcional)').fill('Cliente pide factura')
      await p.getByRole('button', { name: 'Revisar pedido' }).click()
      await p.getByRole('alertdialog').getByText(/Total: \$\s?245\.000/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Crear pedido' }).click()
      await p.waitForURL(/\/pedidos\/1$/)
      await visible(p, 'Pedido #1 creado.')
      const rpc = escrituras.find((e) => e.tabla === 'crear_pedido')
      const [a, b] = rpc.cuerpo.p_lineas
      if (a.precio_unitario !== 6500 || 'precio_unitario' in b || rpc.cuerpo.p_cliente_id !== 3) throw new Error(JSON.stringify(rpc.cuerpo))
    })
    await verificar('detalle: origen de cada precio y total del servidor', async () => {
      await visible(p, /precio manual/)
      await visible(p, /Los Arrayanes · de 20 a 50 unidades/)
      await p.getByText(/^\$\s?245\.000$/).first().waitFor()
      await visible(p, 'Cliente pide factura')
    })
    await verificar('cambiar estado con nota queda en el historial', async () => {
      await p.getByRole('button', { name: 'Marcar como confirmado' }).click()
      await p.getByLabel('Nota (opcional)').fill('Confirmado por WhatsApp')
      await p.getByRole('alertdialog').getByRole('button', { name: 'Marcar como confirmado' }).click()
      await visible(p, 'Pedido #1: confirmado.')
      await visible(p, 'Recibido → Confirmado')
      await visible(p, '“Confirmado por WhatsApp”')
    })
    await verificar('cambiar la cantidad recalcula el precio por tramo (60 → $5.500)', async () => {
      await p.getByRole('button', { name: 'Editar Quesadillo · Unidad' }).click()
      await p.getByLabel('Unidades').fill('60')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Producto actualizado.')
      await p.getByText(/^\$\s?395\.000$/).first().waitFor()
      await visible(p, /Los Arrayanes · más de 50 unidades/)
    })
    await verificar('el resumen copiado no incluye notas internas', async () => {
      await p.getByRole('button', { name: 'Copiar resumen' }).click()
      await visible(p, 'Resumen copiado.')
      const texto = await p.evaluate(() => navigator.clipboard.readText())
      if (!texto.includes('Pedido #1 — Los Arrayanes') || !texto.includes('Total: $ 395.000')) throw new Error(texto)
      if (texto.includes('factura') || texto.includes('Regla') || texto.includes('más de 50')) throw new Error(`filtra datos internos: ${texto}`)
      const wa = await p.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')
      if (!wa?.startsWith('https://wa.me/?text=')) throw new Error(wa)
    })
    await p.screenshot({ path: `${CAPTURAS}/12-detalle-pedido-movil.png`, fullPage: true })
    await verificar('cancelar exige motivo y cierra el pedido', async () => {
      await p.getByRole('button', { name: 'Otro estado' }).click()
      await p.getByRole('menuitem', { name: 'Cancelado' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Cancelar pedido' }).click()
      await visible(p, 'Escribe el motivo de la cancelación.')
      await p.getByLabel('Motivo (obligatorio)').fill('El cliente aplazó el evento')
      await p.getByRole('alertdialog').getByRole('button', { name: 'Cancelar pedido' }).click()
      await visible(p, 'Pedido cerrado: los productos y precios ya no cambian.')
      if (await p.getByRole('button', { name: 'Producto', exact: true }).count()) throw new Error('aún deja agregar productos')
    })
    await verificar('lista: los cancelados salen de "Activos"', async () => {
      await p.goto(`${BASE}/pedidos`)
      await visible(p, 'No hay pedidos con este filtro.')
      await p.getByRole('button', { name: /^Todos/ }).click()
      await visible(p, '#1 · Los Arrayanes')
    })
    await verificar('pedido de un día anterior: queda con su fecha y la entrega con la suya', async () => {
      await p.getByRole('link', { name: 'Nuevo pedido' }).click()
      await p.getByLabel('Cliente', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Los Arrayanes' }).click()
      await p.getByLabel('Unidades de Quesadillo · Unidad').fill('30')
      if ((await p.getByLabel('Fecha del pedido').inputValue()) !== haceDias(0)) throw new Error('la fecha del pedido no empieza en hoy')
      await p.getByLabel('Fecha del pedido').fill(haceDias(10))
      await visible(p, 'Quedará registrado con esta fecha, no con la de hoy.')
      await p.getByRole('button', { name: 'Revisar pedido' }).click()
      await p.getByRole('alertdialog').getByText('Fecha del pedido:').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Crear pedido' }).click()
      await p.waitForURL(/\/pedidos\/2$/)
      const [primero, anterior] = escrituras.filter((e) => e.tabla === 'crear_pedido').map((e) => e.cuerpo)
      if ('p_fecha_pedido' in primero) throw new Error('el pedido de hoy envió fecha')
      if (anterior.p_fecha_pedido !== haceDias(10)) throw new Error(JSON.stringify(anterior))

      await p.getByRole('button', { name: 'Otro estado' }).click()
      await p.getByRole('menuitem', { name: 'Entregado' }).click()
      await p.getByLabel('Fecha del cambio').fill(haceDias(8))
      await p.getByRole('alertdialog').getByText(/Quedará registrado el/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Pedido #2: entregado.')
      const cambios = escrituras.filter((e) => e.tabla === 'cambiar_estado_pedido').map((e) => e.cuerpo)
      if (cambios.at(-1).p_fecha !== haceDias(8)) throw new Error(JSON.stringify(cambios.at(-1)))
      if (cambios.slice(0, -1).some((c) => 'p_fecha' in c)) throw new Error('un cambio de hoy envió fecha')
      await p.getByRole('alertdialog').waitFor({ state: 'hidden' })
    })
    await p.screenshot({ path: `${CAPTURAS}/23-pedido-dia-anterior-movil.png`, fullPage: true })
    await contexto.close()
  }

  // =========================================================================
  // Fase 2: portal mayorista
  // =========================================================================
  {
    const { contexto, p, escrituras } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'pargo@monet.test')
    await p.waitForURL(`${BASE}/portal`)
    await verificar('portal sin pedidos invita a pedir', async () => {
      await visible(p, 'Aún no tienes pedidos')
      await p.getByRole('link', { name: 'Hacer un pedido' }).click()
      await p.waitForURL(/\/portal\/nuevo$/)
    })
    await verificar('el mayorista ve su precio acordado al pedir', async () => {
      await p.getByLabel('Unidades de Envuelto · Unidad').fill('12')
      await p.getByText(/\$\s?5\.000 c\/u/).first().waitFor()
      await p.getByText(/^\$\s?60\.000/).first().waitFor()
      if (await p.getByRole('button', { name: /Escribir precio|Cambiar precio/ }).count()) throw new Error('puede poner precio')
    })
    await p.screenshot({ path: `${CAPTURAS}/13-portal-nuevo-movil.png` })
    await verificar('enviar pedido y verlo como recibido', async () => {
      await p.getByRole('button', { name: 'Revisar pedido' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Enviar pedido' }).click()
      await p.waitForURL(/\/portal\/pedidos\/1$/)
      await visible(p, 'Recibido')
      await p.getByText(/^\$\s?60\.000$/).first().waitFor()
      const rpc = escrituras.find((e) => e.tabla === 'crear_pedido_portal')
      if (JSON.stringify(rpc.cuerpo.p_lineas) !== '[{"presentacion_id":1,"cantidad":12}]') throw new Error(JSON.stringify(rpc.cuerpo))
    })
    await verificar('cancelar su pedido mientras está recibido', async () => {
      await p.getByRole('button', { name: 'Cancelar pedido' }).click()
      await p.getByLabel('Motivo (opcional)').fill('Me equivoqué de cantidad')
      await p.getByRole('alertdialog').getByRole('button', { name: 'Sí, cancelar' }).click()
      await visible(p, 'Pedido #1 cancelado.')
      await visible(p, '“Me equivoqué de cantidad”')
      if (await p.getByRole('button', { name: 'Cancelar pedido' }).count()) throw new Error('sigue mostrando Cancelar')
    })
    await verificar('el pedido cancelado aparece en "Anteriores"', async () => {
      await p.goto(`${BASE}/portal`)
      await visible(p, 'Anteriores')
      await visible(p, '#1')
    })
    await verificar('el mayorista no entra a los pedidos internos', async () => {
      await p.goto(`${BASE}/pedidos/1`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await contexto.close()
  }
  // =========================================================================
  // Fase 3: inventario y producción
  // =========================================================================
  {
    const { contexto, p, escrituras, db } = await nuevoContexto(navegador, movil)
    // Receta del Envuelto con rendimiento y cantidad de arequipe (lo haría la administración).
    db.recetas[0].rendimiento_cantidad = 40
    Object.assign(db.receta_lineas.find((l) => l.receta_id === 1 && l.insumo_id === 3), { cantidad: 2, unidad: 'kg' })
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'

    await ingresar(p, 'bodega@monet.test')
    await p.getByRole('heading', { name: /Marta/ }).waitFor({ timeout: 5000 })

    await verificar('inventario muestra producto, insumos y los que no tienen unidad', async () => {
      await p.goto(`${BASE}/inventario`)
      await visible(p, 'Producto terminado')
      await visible(p, '15 sin unidad de inventario')
      await noVisible(p, 'Configurar')
    })
    await verificar('ui:com-11 bodega ya no registra entradas sueltas: lo comprado entra por Compras', async () => {
      await p.getByRole('button', { name: 'Otro movimiento' }).click()
      await p.getByRole('menuitem', { name: 'Merma' }).waitFor()
      if (await p.getByRole('menuitem', { name: 'Entrada' }).count()) throw new Error('bodega ve Entrada')
      await p.keyboard.press('Escape')
      if (await p.getByRole('link', { name: 'Registrar compra' }).count()) throw new Error('bodega ve Registrar compra sin el permiso')
    })
    // Los 5 kg de arequipe ya entraron por una compra.
    db.movimientos_inventario.push({ id: 1, fecha: haceDias(0), tipo: 'entrada', insumo_id: 3, presentacion_id: null, cantidad: 5000, motivo: 'Compra #1',
      produccion_id: null, pedido_id: null, compra_id: null, client_uuid: null, creado_en: new Date().toISOString() })
    await p.reload()
    await verificar('producción: vista previa de lo que se descuenta y lo que no', async () => {
      await p.getByRole('button', { name: 'Registrar producción' }).first().click()
      await p.getByLabel('Producto').click()
      await p.getByRole('listbox').getByRole('option', { name: /Envuelto/ }).click()
      await p.getByLabel('Unidades producidas').fill('20')
      await visible(p, 'Se descuenta:')
      await p.getByText(/−1\.000 g/).waitFor()
      await visible(p, 'Leche: falta la cantidad en la receta')
    })
    await p.screenshot({ path: `${CAPTURAS}/14-produccion-movil.png`, fullPage: true })
    await verificar('producción exige decir quién hizo los procesos', async () => {
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'Indica quién hizo los procesos.')
      await p.getByRole('radio', { name: /La dueña/ }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText(/existencia 0 und/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Registrar producción' }).click()
      await visible(p, /Producción registrada: \+20 Envuelto\. Se descontaron 1 insumos; 9 no/)
      const rpc = escrituras.find((e) => e.tabla === 'registrar_produccion')
      if (rpc?.cuerpo.p_procesos_por !== 'propios' || !rpc.cuerpo.p_client_uuid) throw new Error(JSON.stringify(rpc))
      await p.getByText(/^20 und$/).first().waitFor()
      await p.getByText(/^4\.000 g$/).first().waitFor()
    })
    await verificar('merma desde el producto: motivo obligatorio y existencia antes/después', async () => {
      await p.getByRole('button', { name: /Envuelto · Unidad/ }).click()
      // Quien solo lleva el inventario no ve costos, y la app ni los consulta.
      await p.getByRole('dialog').getByText('Últimos movimientos').waitFor()
      if (await p.getByText('Historial de costo').count()) throw new Error('bodega ve el historial de costo')
      if (escrituras.some((e) => e.tabla === 'capas_de_item')) throw new Error('consultó costos sin permiso')
      await p.getByRole('dialog').getByRole('button', { name: 'Merma' }).click()
      await p.getByLabel('Cantidad perdida').fill('2')
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'Elige el motivo de la merma.')
      await p.getByRole('radio', { name: 'Se derritió' }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'Elige si fue normal o un accidente.')
      await p.getByRole('radio', { name: /^Normal/ }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText(/20 und → 18 und/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Merma guardada: Envuelto −2 und.')
      const merma = escrituras.findLast((e) => e.tabla === 'movimientos_inventario')
      if (merma.cuerpo.cantidad !== -2 || merma.cuerpo.motivo !== 'Se derritió' || merma.cuerpo.clase_merma !== 'normal') throw new Error(JSON.stringify(merma.cuerpo))
    })
    await verificar('ajuste por conteo guarda solo la diferencia', async () => {
      await p.getByRole('button', { name: 'Otro movimiento' }).click()
      await p.getByRole('menuitem', { name: 'Ajustar por conteo' }).click()
      await p.getByLabel('Producto o insumo').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Arequipe' }).click()
      await p.getByLabel('Cantidad contada').fill('4000')
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'no hay nada que ajustar')
      await p.getByLabel('Cantidad contada').fill('3900')
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Ajuste guardado: Arequipe −100 g.')
      const ajuste = escrituras.findLast((e) => e.tabla === 'movimientos_inventario')
      if (ajuste.cuerpo.tipo !== 'ajuste' || ajuste.cuerpo.cantidad !== -100 || ajuste.cuerpo.motivo !== 'Conteo físico') throw new Error(JSON.stringify(ajuste.cuerpo))
    })
    await verificar('movimientos: historial con filtros', async () => {
      await p.getByRole('tab', { name: 'Movimientos' }).click()
      await visible(p, 'Consumo en producción')
      await p.getByRole('button', { name: 'Mermas' }).click()
      await visible(p, 'Se derritió')
      await noVisible(p, 'Consumo en producción')
    })
    await verificar('ui:anu-01 quien registra ve la producción, pero anularla es de la administración', async () => {
      await p.getByRole('button', { name: 'Todos', exact: true }).click()
      await p.getByRole('button', { name: /Envuelto · Unidad.*Producción/ }).click()
      const ficha = p.getByRole('dialog')
      await ficha.getByText('Lo que registró').waitFor()
      await ficha.getByText('−1.000 g').waitFor()
      await ficha.getByText('Pídele a la administración que la anule.').waitFor()
      if (await ficha.getByRole('button', { name: 'Anular producción' }).count()) throw new Error('bodega ve Anular producción')
      await p.keyboard.press('Escape')
      await ficha.waitFor({ state: 'hidden' })
    })
    await verificar('alerta cuando el producto baja del mínimo', async () => {
      db.presentaciones[0].stock_minimo = 30
      await p.goto(`${BASE}/inventario`)
      await visible(p, '1 alerta de inventario')
      await visible(p, 'Bajo el mínimo')
    })
    await p.screenshot({ path: `${CAPTURAS}/15-inventario-movil.png`, fullPage: true })
    await contexto.close()
  }

  // Anular una producción y registrarla de nuevo (administración, celular).
  {
    const { contexto, p, escrituras, db } = await nuevoContexto(navegador, movil)
    db.recetas[0].rendimiento_cantidad = 40
    Object.assign(db.receta_lineas.find((l) => l.receta_id === 1 && l.insumo_id === 3), { cantidad: 2, unidad: 'kg' })
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'
    db.insumo_costos = db.insumo_costos.filter((k) => k.insumo_id !== 3).concat({ insumo_id: 3, costo_unitario: 10, estado_dato: 'confirmado', nota: null })
    db.ajustes_contables[0].fecha_inicio_contable = haceDias(3)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    const producir = async (unidades, quien) => {
      await p.goto(`${BASE}/inventario`)
      await p.getByRole('button', { name: 'Registrar producción' }).first().click()
      await p.getByLabel('Producto').click()
      await p.getByRole('listbox').getByRole('option', { name: /Envuelto/ }).click()
      await p.getByLabel('Unidades producidas').fill(String(unidades))
      await p.getByRole('radio', { name: quien }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Registrar producción' }).click()
      await visible(p, /Producción registrada/)
    }
    const abrir = async () => {
      await p.goto(`${BASE}/inventario?vista=movimientos`)
      await p.getByRole('button', { name: /Envuelto · Unidad.*Producción/ }).first().click()
      await p.getByRole('dialog').getByText('Lo que registró').waitFor()
    }
    const existencia = (campo, id) => db.movimientos_inventario.filter((m) => m[campo] === id).reduce((t, m) => t + m.cantidad, 0)
    await verificar('ui:anu-02 la ficha explica qué pasa al anular y exige decir qué quedó mal', async () => {
      await producir(20, /Otra persona/)
      await abrir()
      await p.screenshot({ path: `${CAPTURAS}/71-ficha-produccion-movil.png` })
      await p.getByRole('dialog').getByRole('button', { name: 'Anular producción' }).click()
      const aviso = p.getByRole('alertdialog')
      await aviso.getByText('20 und → 0 und').waitFor()
      await aviso.getByText('Vuelve al inventario 1 insumo.', { exact: false }).waitFor()
      await aviso.getByText('ese gasto sigue en Finanzas', { exact: false }).waitFor()
      if (await aviso.getByText('quedará en negativo', { exact: false }).count()) throw new Error('advierte de algo que no pasa')
      await aviso.getByRole('button', { name: 'Anular producción' }).click()
      await aviso.getByText('Elige qué quedó mal.').waitFor()
      if (escrituras.some((e) => e.tabla === 'anular_produccion')) throw new Error('anuló sin motivo')
    })
    await verificar('ui:anu-03 anular deja el inventario y los libros como antes', async () => {
      const aviso = p.getByRole('alertdialog')
      await aviso.getByRole('radio', { name: 'Fecha equivocada' }).click()
      await p.screenshot({ path: `${CAPTURAS}/72-anular-produccion-movil.png` })
      await aviso.getByRole('button', { name: 'Anular producción' }).click()
      await visible(p, /Producción anulada\. Quedan 0 und/)
      await p.getByRole('dialog').getByText(/Anulada el .* por Dueña Monet\. Motivo: Fecha equivocada\./).waitFor()
      const rpc = escrituras.findLast((e) => e.tabla === 'anular_produccion')
      if (rpc.cuerpo.p_motivo !== 'Fecha equivocada') throw new Error(JSON.stringify(rpc.cuerpo))
      if (existencia('presentacion_id', 1) !== 0 || existencia('insumo_id', 3) !== 0) throw new Error('las existencias no volvieron')
      if (db.inventario_capas.some((c) => c.saldo !== 0 || c.costo_saldo !== 0)) throw new Error('quedó valor en las capas')
      const saldos = new Map()
      for (const l of db.comprobante_lineas) saldos.set(l.cuenta_id, (saldos.get(l.cuenta_id) ?? 0) + (l.debito ?? 0) - (l.credito ?? 0))
      if (db.comprobantes.length !== 2 || [...saldos.values()].some((v) => Math.abs(v) > 0.001)) throw new Error('los libros no quedaron en cero')
    })
    await verificar('ui:anu-04 registrar la correcta trae los datos y solo cambia la fecha', async () => {
      await p.getByRole('dialog').getByRole('button', { name: 'Registrar la correcta' }).click()
      await p.getByLabel('Unidades producidas').waitFor()
      if ((await p.getByLabel('Unidades producidas').inputValue()) !== '20') throw new Error('no trajo la cantidad')
      if ((await p.getByRole('radio', { name: /Otra persona/ }).getAttribute('aria-checked')) !== 'true') throw new Error('no trajo quién hizo los procesos')
      await visible(p, /La que anulaste tenía el/)
      await p.getByLabel('Fecha', { exact: true }).fill(haceDias(1))
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Registrar producción' }).click()
      await visible(p, /Producción registrada: \+20 Envuelto/)
      const nueva = db.producciones.at(-1)
      if (db.producciones.length !== 2 || nueva.fecha !== haceDias(1) || nueva.anulada_en) throw new Error(JSON.stringify(nueva))
      if (existencia('presentacion_id', 1) !== 20) throw new Error('la existencia no quedó en 20')
      await p.getByRole('button', { name: 'Producción', exact: true }).click()
      await p.getByText('Anulada', { exact: true }).first().waitFor()
      await p.screenshot({ path: `${CAPTURAS}/73-movimientos-produccion-anulada-movil.png`, fullPage: true })
    })
    await verificar('ui:anu-05 si ya se vendió o se contó, lo advierte antes', async () => {
      db.movimientos_inventario.push({ id: 900, fecha: haceDias(0), tipo: 'venta', presentacion_id: 1, insumo_id: null, cantidad: -6, motivo: 'Venta', produccion_id: null, pedido_id: null, compra_id: null, client_uuid: null, creado_en: new Date().toISOString() })
      db.movimientos_inventario.push({ id: 901, fecha: haceDias(0), tipo: 'ajuste', presentacion_id: 1, insumo_id: null, cantidad: -1, motivo: 'Conteo físico', produccion_id: null, pedido_id: null, compra_id: null, client_uuid: null, creado_en: new Date().toISOString() })
      await abrir()
      await p.getByRole('dialog').getByRole('button', { name: 'Anular producción' }).click()
      const aviso = p.getByRole('alertdialog')
      await aviso.getByText(/13 und → .7 und/).waitFor()
      await aviso.getByText('quedará en negativo hasta que registres la correcta', { exact: false }).waitFor()
      await aviso.getByText('se restaría dos veces', { exact: false }).waitFor()
      await aviso.getByRole('radio', { name: 'Otro' }).click()
      await aviso.getByRole('textbox', { name: 'Cuál fue el motivo' }).fill('Era de otro negocio')
      await p.screenshot({ path: `${CAPTURAS}/74-anular-produccion-vendida-movil.png` })
      await aviso.getByRole('button', { name: 'Cancelar' }).click()
      await p.keyboard.press('Escape')
    })
    await verificar('ui:anu-06 en un mes cerrado no ofrece anular y lleva a reabrirlo', async () => {
      const [anio, mes] = haceDias(1).split('-').map(Number)
      const periodo = db.periodos_contables.find((k) => k.anio === anio && k.mes === mes)
      if (periodo) periodo.estado = 'cerrado'
      else db.periodos_contables.push({ id: 99, anio, mes, estado: 'cerrado', cerrado_en: new Date().toISOString() })
      await abrir()
      const ficha = p.getByRole('dialog')
      await ficha.getByText('ese mes ya está cerrado en contabilidad', { exact: false }).waitFor()
      if (await ficha.getByRole('button', { name: 'Anular producción' }).count()) throw new Error('ofrece anular en un mes cerrado')
      await ficha.getByRole('link', { name: 'Reabrir el mes' }).waitFor()
    })
    await contexto.close()
  }

  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, escritorio)
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'
    db.pedidos.push({ id: 1, cliente_id: 1, fecha_pedido: '2026-12-01T15:00:00Z', fecha_solicitada: null, estado: 'confirmado', notas: null, origen: 'interno', total: 150000, precio_pendiente: false })
    db.pedido_lineas.push({ id: 1, pedido_id: 1, presentacion_id: 1, cantidad: 30, precio_unitario: 5000, precio_manual: false, regla_precio_id: 2, subtotal: 150000 })
    db.movimientos_inventario.push({ id: 1, fecha: '2026-12-01', tipo: 'produccion', presentacion_id: 1, insumo_id: null, cantidad: 12, motivo: null, produccion_id: 1, pedido_id: null, client_uuid: null, creado_en: '2026-12-01T12:00:00Z' })
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('por producir: 30 pedidos − 12 en existencia = 18', async () => {
      await p.goto(`${BASE}/inventario`)
      await visible(p, 'Por producir: 18')
    })
    await verificar('entregar el pedido descuenta el producto', async () => {
      await p.goto(`${BASE}/pedidos/1`)
      await p.getByRole('button', { name: 'Otro estado' }).click()
      await p.getByRole('menuitem', { name: 'Entregado' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Pedido #1: entregado.')
      await p.goto(`${BASE}/inventario`)
      await p.getByText(/^[-−]18 und$/).first().waitFor()
      await visible(p, 'existencia negativa')
    })
    await verificar('la administración sí registra una entrada sin compra; en kilos se guarda en gramos', async () => {
      await p.getByRole('button', { name: 'Otro movimiento' }).click()
      await p.getByRole('menuitem', { name: 'Entrada', exact: true }).click()
      await visible(p, 'Lo comprado se registra en Compras')
      await p.getByLabel('Producto o insumo').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Arequipe' }).click()
      await p.getByLabel('Cantidad que entra').fill('5')
      await p.getByLabel('Unidad', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'kilogramos' }).click()
      await p.getByText(/0 g.*5\.000 g/).first().waitFor()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Entrada guardada: Arequipe +5.000 g.')
      const post = escrituras.find((e) => e.tabla === 'movimientos_inventario')
      if (post?.cuerpo.cantidad !== 5000 || post.cuerpo.tipo !== 'entrada' || !post.cuerpo.client_uuid) throw new Error(JSON.stringify(post))
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'feria@monet.test')
    await verificar('sin permisos de inventario no se entra al inventario', async () => {
      await p.getByRole('heading', { name: /Laura/ }).waitFor({ timeout: 5000 })
      await p.goto(`${BASE}/inventario`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await contexto.close()
  }
  // =========================================================================
  // Fase 4: ingresos, gastos y comprobantes
  // =========================================================================
  {
    const contexto = await navegador.newContext({ ...movil, acceptDownloads: true })
    const { escrituras, control } = await simularSupabase(contexto)
    const p = await contexto.newPage()
    const pdf = { name: 'factura-arequipe.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 factura') }
    await ingresar(p, 'caja@monet.test')
    await p.getByRole('heading', { name: /Sofía/ }).waitFor({ timeout: 5000 })

    await verificar('finanzas vacío del periodo', async () => {
      await p.goto(`${BASE}/finanzas`)
      await visible(p, 'Sin registros en este periodo')
      await visible(p, 'solo tus registros')
    })
    await verificar('el formulario pide categoría y método de pago', async () => {
      await p.getByRole('button', { name: 'Ingreso', exact: true }).click()
      await p.getByLabel('Valor', { exact: true }).fill('150000')
      await p.getByLabel('Concepto', { exact: true }).fill('Venta de mostrador')
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'Elige la categoría.')
      await visible(p, 'Elige cómo se pagó.')
      await p.getByLabel('Categoría', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Otros ingresos' }).click()
      await p.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Nequi' }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText('Ingreso (entra dinero)').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Ingreso guardado: \$\s?150\.000 · Otros ingresos\./)
    })
    await verificar('ui:com-11 al registrar un gasto ya no se ofrecen Insumos ni Empaques', async () => {
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      await visible(p, '¿Compraste ingredientes o empaques?')
      await visible(p, 'Se registran en Compras')
      await p.getByLabel('Categoría', { exact: true }).click()
      const lista = p.getByRole('listbox')
      await lista.getByRole('option', { name: 'Servicios' }).waitFor()
      for (const c of ['Insumos', 'Empaques']) if (await lista.getByRole('option', { name: c, exact: true }).count()) throw new Error(`ofrece ${c}`)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Escape')
    })
    await verificar('gasto con comprobante: confirma, sube a su carpeta y lo enlaza', async () => {
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      await p.getByLabel('Valor', { exact: true }).fill('90000')
      await p.getByLabel('Concepto', { exact: true }).fill('Recibo de la energía')
      await p.getByLabel('Categoría', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Servicios' }).click()
      await p.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Efectivo' }).click()
      await p.locator('input[type=file]').setInputFiles(pdf)
      await visible(p, 'factura-arequipe.pdf')
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText('Gasto (sale dinero)').waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/16-confirmar-gasto-movil.png` })
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar y subir comprobante' }).click()
      await visible(p, /Gasto guardado: \$\s?90\.000 · Servicios\./)
      const subida = escrituras.find((e) => e.metodo === 'UPLOAD')
      if (!subida?.cuerpo.ruta.startsWith('00000000-0000-0000-0000-0000000000a1/') || !subida.cuerpo.ruta.endsWith('.pdf')) throw new Error(JSON.stringify(subida))
      const enlace = escrituras.find((e) => e.tabla === 'movimientos_financieros' && e.metodo === 'PATCH')
      if (enlace?.cuerpo.comprobante_path !== subida.cuerpo.ruta) throw new Error(JSON.stringify(enlace))
      await p.getByLabel('Con comprobante').waitFor()
    })
    await verificar('resumen del periodo: ingresos, gastos y diferencia', async () => {
      await p.getByText(/^\$\s?150\.000$/).first().waitFor()
      await p.getByText(/^\$\s?60\.000$/).first().waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/17-finanzas-movil.png`, fullPage: true })
    await verificar('filtro por tipo', async () => {
      await p.getByRole('button', { name: 'Gastos', exact: true }).click()
      await visible(p, 'Recibo de la energía')
      await noVisible(p, 'Venta de mostrador')
      await p.getByRole('button', { name: 'Todos', exact: true }).click()
    })
    await verificar('exportar CSV listo para Excel', async () => {
      const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exportar a Excel (CSV)' }).click()])
      if (!descarga.suggestedFilename().startsWith('monet-ingresos-gastos-')) throw new Error(descarga.suggestedFilename())
      const texto = (await (await import('node:fs/promises')).readFile(await descarga.path())).toString('utf8')
      if (!texto.startsWith('﻿Fecha;Tipo;Categoría') || !texto.includes(';Recibo de la energía;-90000;Efectivo;;;Sí')) throw new Error(texto)
    })
    await verificar('ver comprobante abre un enlace firmado temporal', async () => {
      await p.getByRole('button', { name: /Recibo de la energía/ }).click()
      const [pestana] = await Promise.all([contexto.waitForEvent('page'), p.getByRole('button', { name: 'Ver comprobante' }).click()])
      await pestana.waitForURL(/\/storage\/v1\/object\/sign\/comprobantes\/00000000-0000-0000-0000-0000000000a1\/.+\.pdf\?token=/)
      await pestana.close()
      if (await p.getByRole('button', { name: 'Eliminar' }).count()) throw new Error('caja ve Eliminar')
      await p.keyboard.press('Escape')
    })
    await verificar('si el comprobante no sube, el gasto queda y se avisa sin fingir éxito', async () => {
      control.fallarSubidas = true
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      await p.getByLabel('Valor', { exact: true }).fill('12000')
      await p.getByLabel('Concepto', { exact: true }).fill('Hielo')
      await p.getByLabel('Categoría', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Otros gastos' }).click()
      await p.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Efectivo' }).click()
      await p.locator('input[type=file]').setInputFiles({ ...pdf, name: 'hielo.pdf' })
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar y subir comprobante' }).click()
      await visible(p, 'El comprobante NO se pudo subir')
      control.fallarSubidas = false
      await p.getByRole('button', { name: /Hielo/ }).click()
      await visible(p, 'Sin comprobante.')
      await p.locator('input[type=file]').setInputFiles({ ...pdf, name: 'hielo.pdf' })
      await p.getByRole('button', { name: 'Subir comprobante' }).click()
      await visible(p, 'Comprobante guardado.')
    })
    await verificar('rechaza archivos que no son foto o PDF', async () => {
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      await p.locator('input[type=file]').setInputFiles({ name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
      await visible(p, 'Usa una foto (JPG, PNG, WEBP, HEIC) o un PDF.')
      await p.keyboard.press('Escape')
    })
    await contexto.close()
  }

  {
    const { contexto, p, db } = await nuevoContexto(navegador, escritorio)
    db.pedidos.push({ id: 1, cliente_id: 1, fecha_pedido: '2026-12-01T15:00:00Z', fecha_solicitada: null, estado: 'entregado', notas: null, origen: 'interno', total: 150000, precio_pendiente: false })
    db.pedido_lineas.push({ id: 1, pedido_id: 1, presentacion_id: 1, cantidad: 30, precio_unitario: 5000, precio_manual: false, regla_precio_id: 2, subtotal: 150000 })
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('pago de un pedido: saldo, formulario prellenado y "Pagado"', async () => {
      await p.goto(`${BASE}/pedidos/1`)
      await p.getByText(/Saldo \$\s?150\.000/).waitFor()
      await p.getByRole('button', { name: 'Pago', exact: true }).click()
      await p.waitForURL(/\/finanzas/)
      if ((await p.getByLabel('Concepto', { exact: true }).inputValue()) !== 'Pago pedido #1 · Restaurante Pargo Rojo') throw new Error('concepto sin prellenar')
      if (nbsp(await p.getByLabel('Valor', { exact: true }).inputValue()) !== '150.000') throw new Error(await p.getByLabel('Valor', { exact: true }).inputValue())
      await p.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transferencia' }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText('Ventas a mayoristas').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Ingreso guardado/)
      await p.goto(`${BASE}/pedidos/1`)
      await visible(p, 'Pagado')
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'ventas@monet.test')
    await verificar('sin permiso de finanzas: no hay pagos ni acceso a finanzas', async () => {
      await p.getByRole('heading', { name: /Andrés/ }).waitFor({ timeout: 5000 })
      await p.goto(`${BASE}/finanzas`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await contexto.close()
  }
  // =========================================================================
  // Fase 5: ferias y eventos, con ventas sin conexión
  // =========================================================================
  const sembrarEvento = (db) => {
    db.eventos.push({ id: 1, nombre: 'Feria del Llano', lugar: 'Villavicencio', fecha_inicio: '2026-11-29', fecha_fin: null, estado: 'en_curso', nota: null })
    db.evento_productos.push({ evento_id: 1, presentacion_id: 1, precio_unitario: 8000 }, { evento_id: 1, presentacion_id: 2, precio_unitario: 8000 })
  }
  const estadoGlobal = (p) => p.getByRole('status').filter({ has: p.locator('a, span') }).first()

  {
    const { contexto, p, escrituras, db } = await nuevoContexto(navegador, movil)
    sembrarEvento(db)
    await ingresar(p, 'feria@monet.test')
    await p.getByRole('heading', { name: /Laura/ }).waitFor({ timeout: 5000 })

    await verificar('preparar el evento para usarlo sin conexión', async () => {
      await p.goto(`${BASE}/ferias`)
      await visible(p, 'Feria del Llano')
      await visible(p, 'No preparado en este dispositivo')
      await p.getByRole('button', { name: 'Preparar sin conexión' }).click()
      await visible(p, 'Evento listo para vender sin conexión en este dispositivo.')
      await visible(p, 'Listo sin conexión')
    })
    await verificar('venta rápida con conexión: un cobro, dos productos, mismo grupo', async () => {
      await p.getByRole('link', { name: /Feria del Llano/ }).click()
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Agregar Quesadillo · Unidad/ }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?24\.000/ }).click()
      await visible(p, /Venta de \$\s?24\.000 registrada; enviando/)
      await p.getByText('2 Envuelto + 1 Quesadillo').waitFor()
      await p.getByText('Guardada', { exact: true }).first().waitFor({ timeout: 10000 })
      const ventas = escrituras.filter((e) => e.tabla === 'evento_ventas')
      if (ventas.length !== 2 || ventas[0].cuerpo.grupo !== ventas[1].cuerpo.grupo || ventas.some((v) => v.cuerpo.precio_unitario !== 8000 || !v.cuerpo.client_uuid)) {
        throw new Error(JSON.stringify(ventas.map((v) => v.cuerpo)))
      }
    })
    await verificar('sin conexión: la venta queda pendiente y se avisa', async () => {
      await contexto.setOffline(true)
      await visible(p, 'Sin conexión: puedes seguir vendiendo')
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?8\.000/ }).click()
      await visible(p, /guardada en este dispositivo/)
      await visible(p, 'Pendiente de sincronizar')
      await p.getByText('Sin conexión · 1 pendiente').waitFor()
    })
    await verificar('gasto del evento sin conexión', async () => {
      await p.getByRole('tab', { name: 'Gastos' }).click()
      await p.getByRole('button', { name: 'Registrar gasto del evento' }).click()
      await p.getByLabel('Valor', { exact: true }).fill('12000')
      await p.getByLabel('Concepto', { exact: true }).fill('Hielo')
      // Sin diálogo: el botón ya dice cuánto se registra.
      await p.getByRole('button', { name: /Registrar gasto de \$\s?12\.000/ }).click()
      await visible(p, 'Gasto guardado en este dispositivo')
      await p.getByText('Sin conexión · 2 pendientes').waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/18-feria-sin-conexion-movil.png`, fullPage: true })
    await verificar('cerrar sesión con pendientes pide confirmación', async () => {
      await p.getByRole('button', { name: 'Más' }).click()
      await p.getByRole('dialog').getByRole('button', { name: 'Cerrar sesión' }).click()
      await p.getByRole('alertdialog').getByText('Tienes 2 registros sin enviar').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click()
      await p.getByRole('alertdialog').waitFor({ state: 'hidden' })
      await p.keyboard.press('Escape')
      await p.getByRole('dialog').waitFor({ state: 'hidden' })
    })
    await verificar('al volver la señal se sincroniza solo', async () => {
      await contexto.setOffline(false)
      await p.getByText('Guardado', { exact: true }).first().waitFor({ timeout: 15000 })
      const gasto = escrituras.find((e) => e.tabla === 'movimientos_financieros' && e.metodo === 'POST')
      if (gasto?.cuerpo.evento_id !== 1 || gasto.cuerpo.valor !== 12000 || !gasto.cuerpo.client_uuid) throw new Error(JSON.stringify(gasto))
      if (escrituras.filter((e) => e.tabla === 'evento_ventas').length !== 3) throw new Error('faltan ventas')
      await noVisible(p, 'Pendiente de sincronizar')
    })
    await verificar('si el servidor rechaza una venta, queda "Falló" con el motivo y se puede descartar', async () => {
      await p.getByRole('tab', { name: 'Ventas' }).click()
      await contexto.setOffline(true)
      await p.getByRole('button', { name: /Agregar Quesadillo · Unidad/ }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?8\.000/ }).click()
      db.evento_productos.find((x) => x.presentacion_id === 2).precio_unitario = 9000
      await contexto.setOffline(false)
      await visible(p, /El precio de Quesadillo en el evento cambió \(ahora \$\s?9\.000\)/)
      await p.getByText('1 registro falló').waitFor()
      await p.getByRole('button', { name: 'Descartar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Quitar venta' }).click()
      await visible(p, 'Venta quitada del dispositivo.')
      await p.getByText('Guardado', { exact: true }).first().waitFor({ timeout: 10000 })
    })
    await verificar('cuadre por método de pago', async () => {
      await p.getByRole('tab', { name: 'Cuadre' }).click()
      await p.getByRole('tabpanel').getByText(/^\$\s?32\.000$/).first().waitFor()
    })
    await contexto.close()
  }

  {
    // Con service worker: la app abre y vende aunque se recargue sin señal.
    const contexto = await navegador.newContext({ ...movil, serviceWorkers: 'allow' })
    const { db, escrituras } = await simularSupabase(contexto)
    sembrarEvento(db)
    const p = await contexto.newPage()
    await ingresar(p, 'feria@monet.test')
    await p.getByRole('heading', { name: /Laura/ }).waitFor({ timeout: 5000 })
    await p.goto(`${BASE}/ferias/1`)
    await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).waitFor()
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await verificar('modo avión: recargar la app abre el evento y deja vender', async () => {
      await contexto.setOffline(true)
      await p.reload()
      await p.getByRole('heading', { name: 'Feria del Llano' }).waitFor({ timeout: 10000 })
      await visible(p, 'Sin conexión: puedes seguir vendiendo')
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?8\.000/ }).click()
      await visible(p, 'Pendiente de sincronizar')
    })
    await verificar('modo avión: al volver la señal se envía lo vendido', async () => {
      await contexto.setOffline(false)
      await p.getByText('Guardada', { exact: true }).first().waitFor({ timeout: 20000 })
      if (!escrituras.some((e) => e.tabla === 'evento_ventas')) throw new Error('no llegó la venta')
    })
    await contexto.close()
  }

  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, escritorio)
    sembrarEvento(db)
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date())
    db.evento_ventas.push(
      { id: 1, evento_id: 1, presentacion_id: 1, cantidad: 2, precio_unitario: 8000, total: 16000, metodo_pago_id: 1, vendido_en: `${hoy}T10:00:00-05:00`, client_uuid: 'v1', grupo: 'g1' },
      { id: 2, evento_id: 1, presentacion_id: 2, cantidad: 1, precio_unitario: 8000, total: 8000, metodo_pago_id: 2, vendido_en: `${hoy}T11:00:00-05:00`, client_uuid: 'v2', grupo: 'g2' },
    )
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('la utilidad no se inventa si no hay costos confirmados', async () => {
      await p.goto(`${BASE}/ferias/1`)
      await visible(p, 'Sin calcular: ningún producto vendido tiene costo confirmado')
    })
    await p.screenshot({ path: `${CAPTURAS}/19-evento-admin-escritorio.png` })
    await verificar('las ventas de ferias se suman a los ingresos', async () => {
      await p.goto(`${BASE}/finanzas`)
      await visible(p, 'Ventas en Feria del Llano')
      await visible(p, '2 und · Efectivo · venta de feria')
      await visible(p, /Incluye \$\s?24\.000 de ventas en ferias/)
    })
    await verificar('crear evento lleva a su página con la lista de precios', async () => {
      await p.goto(`${BASE}/ferias`)
      await p.getByRole('button', { name: 'Nuevo evento' }).click()
      await p.getByLabel('Nombre').fill('Feria de Navidad')
      await p.getByRole('button', { name: 'Crear evento' }).click()
      await p.waitForURL(/\/ferias\/2$/)
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad a \$\s?8\.000/ }).waitFor()
    })
    await verificar('feria que ya pasó: ventas y gastos quedan con la fecha del evento', async () => {
      await p.goto(`${BASE}/ferias/1`)
      if ((await p.getByLabel('Fecha de la venta').inputValue()) !== hoy) throw new Error('la venta no empieza con la fecha de hoy')
      await p.getByRole('button', { name: /Usar la fecha del evento/ }).click()
      await visible(p, 'Día anterior')
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await visible(p, /Esta venta quedará registrada el .*29 de noviembre/)
      await p.getByRole('button', { name: /Cobrar \$\s?8\.000/ }).click()
      await visible(p, /Venta de \$\s?8\.000 registrada con fecha/)
      await p.getByRole('tab', { name: 'Gastos' }).click()
      await p.getByRole('button', { name: 'Registrar gasto del evento' }).click()
      if ((await p.getByLabel('Fecha', { exact: true }).inputValue()) !== '2026-11-29') throw new Error('el gasto no toma la fecha que se está cargando')
      await p.getByLabel('Valor', { exact: true }).fill('15000')
      await p.getByLabel('Concepto', { exact: true }).fill('Transporte')
      await p.getByText(/Queda con fecha/).waitFor()
      await p.getByRole('button', { name: /Registrar gasto de \$\s?15\.000/ }).click()
      await esperar(() => escrituras.some((e) => e.tabla === 'movimientos_financieros' && e.metodo === 'POST'))
      const venta = escrituras.find((e) => e.tabla === 'evento_ventas' && e.metodo === 'POST')
      if (venta?.cuerpo.vendido_en !== '2026-11-29T17:00:00.000Z') throw new Error(JSON.stringify(venta?.cuerpo))
      const gasto = escrituras.find((e) => e.tabla === 'movimientos_financieros' && e.metodo === 'POST')
      if (gasto.cuerpo.fecha !== '2026-11-29') throw new Error(JSON.stringify(gasto.cuerpo))
    })
    await p.screenshot({ path: `${CAPTURAS}/24-feria-dia-anterior-escritorio.png` })
    await contexto.close()
  }

  // =========================================================================
  // Descuentos en las ventas: por porcentaje o en pesos
  // =========================================================================
  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, movil)
    sembrarEvento(db)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('feria: descuento por porcentaje, repartido entre los productos', async () => {
      await p.goto(`${BASE}/ferias/1`)
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Agregar Quesadillo · Unidad/ }).click()
      await p.getByRole('button', { name: 'Agregar descuento' }).click()
      await p.getByLabel('Porcentaje de descuento').fill('10')
      await p.getByText('Descuento 10 %').waitFor({ timeout: 5000 })
      await p.getByText(/−\$\s?2\.400/).waitFor({ timeout: 5000 })
      await p.getByRole('button', { name: /Cobrar \$\s?21\.600/ }).waitFor({ timeout: 5000 })
    })
    await p.getByRole('button', { name: /^Cobrar/ }).scrollIntoViewIfNeeded()
    await capturaLimpia(p, { path: `${CAPTURAS}/71-feria-descuento-movil.png` })
    await verificar('feria: al cobrar, cada renglón lleva su parte y el campo queda limpio', async () => {
      await p.getByRole('button', { name: /Cobrar \$\s?21\.600/ }).click()
      await visible(p, /Venta de \$\s?21\.600 registrada/)
      await esperar(() => escrituras.filter((e) => e.tabla === 'evento_ventas').length === 2)
      const ventas = escrituras.filter((e) => e.tabla === 'evento_ventas').map((e) => `${e.cuerpo.presentacion_id}:${e.cuerpo.precio_unitario}:${e.cuerpo.descuento}`).sort()
      if (ventas.join() !== '1:8000:1600,2:8000:800') throw new Error(ventas.join())
      await p.getByText(/· descuento \$\s?2\.400/).waitFor({ timeout: 5000 })
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: 'Agregar descuento' }).waitFor({ timeout: 5000 })
    })
    await verificar('feria: en pesos no deja pasarse del valor, y se puede quitar', async () => {
      await p.getByRole('button', { name: 'Agregar descuento' }).click()
      await p.getByLabel('Porcentaje de descuento').fill('10')
      await p.getByRole('radio', { name: 'En pesos' }).click()
      if (await p.getByLabel('Descuento en pesos').inputValue()) throw new Error('el 10 % pasó a ser $10')
      await p.getByLabel('Descuento en pesos').fill('9000')
      await p.getByText(/El descuento no puede ser mayor que \$\s?8\.000/).waitFor({ timeout: 5000 })
      if (await p.getByRole('button', { name: /^Cobrar/ }).isEnabled()) throw new Error('deja cobrar')
      await p.getByLabel('Descuento en pesos').fill('1500')
      await p.getByRole('button', { name: /Cobrar \$\s?6\.500/ }).waitFor({ timeout: 5000 })
      await revisarAxe(p, 'Feria con descuento')
      await p.getByRole('button', { name: 'Quitar descuento' }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?8\.000/ }).waitFor({ timeout: 5000 })
    })
    await verificar('feria: las ventas y el cuadre suman lo cobrado', async () => {
      await p.getByRole('tab', { name: 'Cuadre' }).click()
      await p.getByRole('tabpanel').getByText(/^\$\s?21\.600$/).waitFor({ timeout: 5000 })
      await p.getByRole('tabpanel').getByText(/^\$\s?14\.400$/).waitFor({ timeout: 5000 })
    })
    await contexto.close()
  }
  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    sembrarEvento(db)
    await ingresar(p, 'feria@monet.test')
    await p.getByRole('heading', { name: /Laura/ }).waitFor({ timeout: 5000 })
    await verificar('feria: quien solo atiende no ve el descuento', async () => {
      await p.goto(`${BASE}/ferias/1`)
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?8\.000/ }).waitFor({ timeout: 5000 })
      await noVisible(p, 'Agregar descuento')
    })
    await contexto.close()
  }
  {
    const { contexto, p, escrituras } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'ventas@monet.test')
    await p.getByRole('heading', { name: /Andrés/ }).waitFor({ timeout: 5000 })
    await verificar('pedido nuevo con descuento: se ve en el total y antes de crear', async () => {
      await p.goto(`${BASE}/pedidos/nuevo?cliente=3`)
      await p.getByLabel('Unidades de Quesadillo · Unidad').fill('30')
      await p.getByRole('button', { name: 'Agregar descuento' }).click()
      await p.getByLabel('Porcentaje de descuento').fill('10')
      await p.getByText(/^Descuento −\$\s?18\.000$/).waitFor({ timeout: 5000 })
      await p.getByRole('button', { name: 'Revisar pedido' }).click()
      await p.getByRole('alertdialog').getByText('Descuento 10 %').waitFor({ timeout: 5000 })
      await p.getByRole('alertdialog').getByText(/Total: \$\s?162\.000/).waitFor({ timeout: 5000 })
      await p.getByRole('alertdialog').getByRole('button', { name: 'Crear pedido' }).click()
      await p.waitForURL(/\/pedidos\/1$/)
      const rpc = escrituras.find((e) => e.tabla === 'crear_pedido')
      if (rpc.cuerpo.p_descuento_tipo !== 'porcentaje' || rpc.cuerpo.p_descuento_valor !== 10) throw new Error(JSON.stringify(rpc.cuerpo))
    })
    await verificar('detalle del pedido: subtotal, descuento y total', async () => {
      await p.getByText(/^\$\s?162\.000$/).first().waitFor({ timeout: 5000 })
      await p.getByText(/^−\$\s?18\.000$/).waitFor({ timeout: 5000 })
      await p.getByText(/^\$\s?180\.000$/).first().waitFor({ timeout: 5000 })
    })
    await p.getByRole('button', { name: 'Cambiar descuento' }).scrollIntoViewIfNeeded()
    await capturaLimpia(p, { path: `${CAPTURAS}/72-pedido-descuento-movil.png` })
    await verificar('cambiar el descuento del pedido a pesos, y quitarlo', async () => {
      await p.getByRole('button', { name: 'Cambiar descuento' }).click()
      await p.getByRole('dialog').getByRole('radio', { name: 'En pesos' }).click()
      await p.getByRole('dialog').getByLabel('Descuento en pesos').fill('20000')
      await p.getByRole('dialog').getByText(/^\$\s?160\.000$/).waitFor({ timeout: 5000 })
      await p.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Descuento guardado.')
      await p.getByText(/^\$\s?160\.000$/).first().waitFor({ timeout: 5000 })
      await p.getByRole('button', { name: 'Cambiar descuento' }).click()
      await p.getByRole('dialog').getByRole('button', { name: 'Quitar descuento' }).click()
      await p.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'El pedido quedó sin descuento.')
      await p.getByRole('button', { name: 'Agregar descuento' }).waitFor({ timeout: 5000 })
    })
    await contexto.close()
  }

  // =========================================================================
  // Fase 6: inicio, informes y ajustes
  // =========================================================================
  const sembrarVentas = (db) => {
    const ahora = new Date().toISOString()
    db.eventos.push({ id: 1, nombre: 'Feria del Llano', lugar: null, fecha_inicio: '2026-11-29', fecha_fin: null, estado: 'en_curso', nota: null })
    db.pedidos.push(
      { id: 1, cliente_id: 1, fecha_pedido: ahora, fecha_solicitada: null, estado: 'entregado', notas: null, origen: 'interno', total: 150000, precio_pendiente: false },
      { id: 2, cliente_id: 3, fecha_pedido: ahora, fecha_solicitada: '2026-11-20', estado: 'confirmado', notas: null, origen: 'portal', total: 180000, precio_pendiente: false },
    )
    db.pedido_lineas.push(
      { id: 1, pedido_id: 1, presentacion_id: 1, cantidad: 30, precio_unitario: 5000, precio_manual: false, regla_precio_id: 2, subtotal: 150000 },
      { id: 2, pedido_id: 2, presentacion_id: 2, cantidad: 30, precio_unitario: 6000, precio_manual: false, regla_precio_id: 4, subtotal: 180000 },
    )
    db.pedido_historial.push(
      { id: 1, pedido_id: 1, estado_anterior: null, estado_nuevo: 'recibido', nota: null, creado_en: ahora },
      { id: 2, pedido_id: 1, estado_anterior: 'listo', estado_nuevo: 'entregado', nota: null, creado_en: ahora },
    )
    db.evento_ventas.push({ id: 1, evento_id: 1, presentacion_id: 1, cantidad: 3, precio_unitario: 8000, total: 24000, metodo_pago_id: 1, vendido_en: ahora, client_uuid: 'v1', grupo: 'g1' })
    db.bitacora.push({ id: 1, tabla: 'pedidos', registro_id: '1', accion: 'update', usuario: '00000000-0000-0000-0000-00000000000a', datos: { estado: 'entregado' }, creado_en: ahora })
  }

  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, escritorio)
    sembrarVentas(db)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('inicio: ventas del mes (pedidos entregados + ferias) y margen sin inventar', async () => {
      await p.getByRole('link', { name: /^Ventas/ }).getByText(/^\$\s?174\.000$/).waitFor({ timeout: 8000 })
      await visible(p, /Pedidos \$\s?150\.000 · Ferias \$\s?24\.000/)
      await p.getByRole('link', { name: /Margen estimado/ }).getByText('Sin calcular').waitFor()
    })
    await verificar('inicio: pedidos pendientes con vencidos, por producir y ferias', async () => {
      await visible(p, '1 activo · 1 vencido')
      await visible(p, /#2 · Los Arrayanes/)
      await visible(p, 'Faltan 30')
      await p.getByRole('link', { name: /^Feria del Llano/ }).waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/20-inicio-admin-escritorio.png`, fullPage: true })

    await verificar('informes: totales, gráfica con leyenda y tooltip por teclado', async () => {
      await p.goto(`${BASE}/informes`)
      await p.getByText(/^\$\s?174\.000$/).first().waitFor()
      const grafica = p.getByRole('group', { name: 'Ventas por día' })
      await grafica.waitFor()
      await p.getByText('Pedidos', { exact: true }).first().waitFor()
      const columna = grafica.getByRole('img').filter({ hasText: '' }).nth(Number(haceDias(0).slice(8)) - 1) // el día de hoy en Bogotá, como la app
      await columna.focus()
      const tip = p.getByRole('tooltip')
      await tip.getByText(/^\$\s?174\.000$/).waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/21-informe-ventas-escritorio.png`, fullPage: true })
    await verificar('informes: vista de tabla y rankings', async () => {
      await p.getByRole('button', { name: 'Ver tabla' }).click()
      await p.getByRole('columnheader', { name: 'Ferias' }).waitFor()
      await p.getByRole('button', { name: 'Ver gráfica' }).click()
      await p.getByRole('img', { name: /Envuelto · Unidad: \$\s?174\.000/ }).waitFor()
      await p.getByRole('img', { name: /Restaurante Pargo Rojo: \$\s?150\.000/ }).waitFor()
    })
    await verificar('informes: exportar detalle de ventas', async () => {
      const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exportar detalle a Excel (CSV)' }).click()])
      const texto = (await (await import('node:fs/promises')).readFile(await d.path())).toString('utf8')
      if (!texto.includes(';Pedido;#1;Restaurante Pargo Rojo;;Envuelto · Unidad;30;150000;No') || !texto.includes(';Feria;;;Feria del Llano;')) throw new Error(texto)
    })
    await verificar('informes: margen dice qué quedó fuera por falta de costos', async () => {
      await p.getByRole('tab', { name: 'Margen' }).click()
      await visible(p, /33 unidades \(\$\s?174\.000 en ventas\) no tienen costo confirmado/)
    })
    await verificar('informes: actividad con nombre de quien hizo el cambio', async () => {
      await p.getByRole('tab', { name: 'Actividad' }).click()
      await visible(p, 'cambió Pedido #1 (estado: entregado)')
      await p.getByText('Dueña Monet', { exact: true }).first().waitFor()
    })

    await verificar('ajustes: invitar usuario y error si el correo ya existe', async () => {
      await p.goto(`${BASE}/ajustes`)
      await visible(p, 'Laura Feria')
      await p.getByRole('button', { name: 'Invitar usuario' }).click()
      await p.getByLabel('Correo').fill('nueva@monet.test')
      await p.getByLabel('Nombre', { exact: true }).fill('Camila Ventas')
      await p.getByLabel(/^Pedidos/).click()
      await p.getByRole('button', { name: 'Enviar invitación' }).click()
      await visible(p, 'Invitación enviada a nueva@monet.test.')
      await visible(p, 'Camila Ventas')
      const fn = escrituras.find((e) => e.tabla === 'gestionar-usuarios')
      if (fn?.cuerpo.accion !== 'invitar' || fn.cuerpo.rol !== 'operador' || fn.cuerpo.permisos.pedidos !== true) throw new Error(JSON.stringify(fn))
      await p.getByRole('button', { name: 'Invitar usuario' }).click()
      await p.getByLabel('Correo').fill('feria@monet.test')
      await p.getByRole('button', { name: 'Enviar invitación' }).click()
      await visible(p, 'Ya existe una cuenta con ese correo.')
      await p.keyboard.press('Escape')
    })
    await verificar('ajustes: cambiar permisos de una cuenta', async () => {
      await p.getByRole('button', { name: /^Editar Laura Feria\b/ }).click()
      await p.getByLabel(/^Inventario/).click()
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Cuenta actualizada. Los cambios aplican de inmediato.')
      const patch = escrituras.find((e) => e.tabla === 'perfiles')
      if (patch?.cuerpo.perm_inventario !== true || patch.cuerpo.perm_ferias !== true) throw new Error(JSON.stringify(patch))
    })
    await verificar('ajustes: no se puede desactivar la propia cuenta', async () => {
      await p.getByRole('button', { name: /^Editar Dueña Monet\b/ }).click()
      if (!(await p.getByLabel(/Cuenta activa/).isDisabled())) throw new Error('se puede desactivar a sí misma')
      await p.keyboard.press('Escape')
    })
    await verificar('ajustes: nuevo estado de pedido y método de pago', async () => {
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Agregar' }).first().click()
      await p.getByLabel('Nombre').fill('En camino')
      await visible(p, 'Código interno: en_camino')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Estado guardado.')
      const post = escrituras.find((e) => e.tabla === 'estados_pedido')
      if (post?.cuerpo.codigo !== 'en_camino') throw new Error(JSON.stringify(post))
      await p.getByRole('button', { name: 'Agregar' }).nth(2).click()
      await p.getByLabel('Nombre').fill('Bold')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Método de pago guardado.')
      const metodo = escrituras.find((e) => e.tabla === 'metodos_pago')
      if (metodo?.cuerpo.nombre !== 'Bold' || 'id' in metodo.cuerpo) throw new Error(JSON.stringify(metodo))
    })
    await verificar('ajustes: datos del negocio', async () => {
      await p.getByRole('tab', { name: 'Negocio' }).click()
      await p.getByLabel('NIT (opcional)').fill('900.123.456-7')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Datos del negocio guardados.')
    })
    await contexto.close()
  }

  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    sembrarVentas(db)
    await ingresar(p, 'feria@monet.test')
    await verificar('inicio del operador de ferias: sin cifras del negocio, con sus eventos', async () => {
      await p.getByRole('heading', { name: /Laura/ }).waitFor({ timeout: 5000 })
      await p.getByRole('link', { name: /^Feria del Llano/ }).waitFor()
      // Con la feria en curso, el botón grande lleva directo a vender.
      await p.getByRole('link', { name: 'Vender en Feria del Llano' }).waitFor()
      await noVisible(p, 'Margen estimado')
      await noVisible(p, 'Pedidos pendientes')
    })
    await p.screenshot({ path: `${CAPTURAS}/22-inicio-operador-movil.png` })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 1: cola con motivo, revisión de solo lectura y permisos
  // =========================================================================
  {
    const contexto = await navegador.newContext({ ...escritorio, acceptDownloads: true })
    const { db, escrituras } = await simularSupabase(contexto)
    const p = await contexto.newPage()
    db.categorias_finanzas.find((c) => c.nombre === 'Servicios').cuenta_id = null
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:cont-01 un gasto sin cuenta se guarda igual y queda por contabilizar con su motivo', async () => {
      await p.goto(`${BASE}/finanzas`)
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      await p.getByLabel('Valor', { exact: true }).fill('80000')
      await p.getByLabel('Concepto', { exact: true }).fill('Internet de diciembre')
      await p.getByLabel('Categoría', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Servicios' }).click()
      await p.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transferencia' }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Gasto guardado: \$\s?80\.000 · Servicios\./)
      await p.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Contabilidad' }).click()
      await visible(p, 'Contabilidad en práctica')
      await visible(p, 'La categoría «Servicios» no tiene cuenta contable asignada.')
      await visible(p, 'Internet de diciembre')
    })
    await p.screenshot({ path: `${CAPTURAS}/25-contabilidad-por-contabilizar.png` })
    await verificar('ui:cont-01 al asignar la cuenta, lo pendiente se contabiliza solo', async () => {
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'A qué cuenta va cada cosa' }).click()
      await visible(p, 'Falta la cuenta')
      await p.getByRole('combobox', { name: 'Cuenta de Servicios' }).click()
      await p.getByRole('listbox').getByRole('option', { name: '513595 · Otros servicios' }).click()
      await visible(p, 'Guardado. 1 registro pendiente quedó contabilizado.')
      const rpc = escrituras.find((e) => e.tabla === 'asignar_cuenta_contable')
      if (rpc?.cuerpo.p_que !== 'categoria') throw new Error(JSON.stringify(rpc))
      await p.getByRole('tab', { name: /Por contabilizar/ }).click()
      await visible(p, 'Todo está contabilizado')
    })
    await verificar('comprobantes: el gasto quedó como CE-1 y cuadra', async () => {
      await p.getByRole('tab', { name: 'Comprobantes' }).click()
      await p.getByRole('button', { name: /Internet de diciembre/ }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Comprobante CE-1').waitFor()
      await hoja.getByText('513595 Otros servicios').waitFor()
      await hoja.getByText('111005 Banco').waitFor()
      await hoja.getByText('Sumas iguales').waitFor()
      await hoja.getByText(/corrige|cambia o borra ese registro/i).waitFor()
      if (await hoja.getByRole('button', { name: 'Reversar' }).count()) throw new Error('deja reversar a mano un comprobante de la operación')
      await p.keyboard.press('Escape')
    })
    await p.screenshot({ path: `${CAPTURAS}/26-contabilidad-comprobantes.png` })
    await verificar('aporte de capital: se crea el socio y el comprobante contra patrimonio', async () => {
      await p.getByRole('button', { name: 'Aporte de capital' }).click()
      await p.getByRole('button', { name: 'Crear socio' }).click()
      await p.getByLabel('Nombre o razón social').fill('Belmar Santanilla')
      await p.getByRole('button', { name: 'Crear tercero' }).click()
      await visible(p, 'Tercero creado.')
      await p.getByLabel('Valor', { exact: true }).fill('5000000')
      await p.getByLabel('¿A dónde entró la plata?').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Banco' }).click()
      await p.getByRole('button', { name: 'Registrar aporte' }).click()
      await visible(p, 'Aporte registrado.')
      await p.getByRole('button', { name: /Aporte de capital de Belmar Santanilla/ }).click()
      await p.getByRole('dialog').getByText('310505 Capital suscrito y pagado').waitFor()
      await p.getByRole('dialog').getByRole('button', { name: 'Reversar' }).waitFor()
      await p.keyboard.press('Escape')
    })
    await verificar('asiento a mano: no deja guardar si no cuadra', async () => {
      await p.getByRole('button', { name: 'Asiento a mano' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Descripción').fill('Ajuste de prueba')
      await hoja.getByRole('combobox', { name: 'Elige la cuenta' }).first().click()
      await p.getByRole('listbox').getByRole('option', { name: '519595 · Gastos diversos' }).click()
      await hoja.getByLabel('Débito del renglón 1').fill('20000')
      await hoja.getByRole('combobox', { name: 'Elige la cuenta' }).nth(1).click()
      await p.getByRole('listbox').getByRole('option', { name: '110505 · Caja general' }).click()
      await hoja.getByLabel('Crédito del renglón 2').fill('15000')
      await hoja.getByLabel('Descripción').click()
      await hoja.getByText(/Diferencia \$\s?5\.000/).waitFor()
      await hoja.getByRole('button', { name: 'Registrar asiento' }).click()
      await hoja.getByText('Los débitos y los créditos deben sumar lo mismo para poder guardar.').waitFor()
      if (escrituras.some((e) => e.tabla === 'registrar_nota_contable')) throw new Error('envió un asiento descuadrado')
      await hoja.getByLabel('Crédito del renglón 2').fill('20000')
      await hoja.getByLabel('Descripción').click()
      await hoja.getByText('Cuadra').waitFor()
      await hoja.getByRole('button', { name: 'Registrar asiento' }).click()
      await visible(p, 'Nota contable registrada.')
    })
    await verificar('libros: balance de prueba con sumas iguales y auxiliar de una cuenta', async () => {
      await p.getByRole('tab', { name: 'Libros' }).click()
      await visible(p, 'Sumas iguales')
      await p.getByRole('button', { name: '111005 Banco' }).click()
      await visible(p, 'Saldo anterior')
      await visible(p, /Aporte de capital de Belmar Santanilla/)
      await visible(p, /\$\s?4\.920\.000/)
    })
    await p.screenshot({ path: `${CAPTURAS}/27-contabilidad-libros.png` })
    await verificar('configuración: cargar catálogo avisa los renglones malos y carga los buenos', async () => {
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Catálogo de cuentas' }).click()
      await p.getByRole('button', { name: 'Cargar catálogo', exact: true }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('O pega aquí las cuentas').fill('Código;Nombre\n513530;Energía eléctrica\nabc;Sin código')
      await hoja.getByText('"abc" no es un código de cuenta.').waitFor()
      await hoja.getByLabel('O pega aquí las cuentas').fill('Código;Nombre\n513530;Energía eléctrica\n110505;Caja menor')
      await hoja.getByRole('button', { name: 'Cargar 2 cuentas' }).click()
      await visible(p, 'Catálogo cargado: 1 nuevas, 1 actualizadas.')
      await visible(p, 'Energía eléctrica')
    })
    await verificar('cierre: cerrar el mes impide registrar con esa fecha', async () => {
      await p.getByRole('tab', { name: 'Cierre' }).click()
      await p.getByRole('button', { name: 'Revisar y cerrar' }).first().click()
      await p.getByRole('dialog').getByRole('button', { name: 'Cerrar el mes' }).click()
      await visible(p, 'Mes cerrado.')
      await p.getByRole('button', { name: 'Reabrir' }).waitFor()
    })
    await contexto.close()
  }

  {
    const contexto = await navegador.newContext({ ...escritorio, acceptDownloads: true })
    const { db, escrituras } = await simularSupabase(contexto)
    const p = await contexto.newPage()
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    // Un gasto ya contabilizado para que la contadora tenga qué revisar.
    await p.goto(`${BASE}/finanzas`)
    await p.getByRole('button', { name: 'Gasto', exact: true }).click()
    await p.getByLabel('Valor', { exact: true }).fill('90000')
    await p.getByLabel('Concepto', { exact: true }).fill('Recibo de la energía')
    await p.getByLabel('Categoría', { exact: true }).click()
    await p.getByRole('listbox').getByRole('option', { name: 'Servicios' }).click()
    await p.getByLabel('Método de pago').click()
    await p.getByRole('listbox').getByRole('option', { name: 'Efectivo' }).click()
    await p.getByRole('button', { name: 'Revisar' }).click()
    await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
    await visible(p, /Gasto guardado/)
    await p.goto(`${BASE}/cuenta`)
    await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
    await p.waitForURL(/\/ingresar/)

    await ingresar(p, 'contadora@monet.test')
    await verificar('ui:cont-02 la contadora entra directo a Contabilidad y no ve el resto de la app', async () => {
      await p.waitForURL(`${BASE}/contabilidad`)
      await visible(p, 'Tu cuenta es de solo lectura.')
      const barra = p.getByRole('navigation', { name: 'Secciones' })
      await barra.getByRole('link', { name: 'Contabilidad' }).waitFor()
      for (const t of ['Pedidos', 'Inventario', 'Finanzas', 'Ajustes']) {
        if (await barra.getByRole('link', { name: t, exact: true }).count()) throw new Error(`ve ${t}`)
      }
      await p.goto(`${BASE}/finanzas`)
      await visible(p, 'No tienes acceso a esta sección')
      await p.goto(`${BASE}/contabilidad`)
    })
    await verificar('ui:cont-02 lee y exporta el libro diario, el balance y el auxiliar', async () => {
      const fs = await import('node:fs/promises')
      await p.getByRole('tab', { name: 'Comprobantes' }).click()
      await visible(p, 'Recibo de la energía')
      let [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar libro diario' }).click()])
      let texto = (await fs.readFile(await d.path())).toString('utf8')
      if (!d.suggestedFilename().startsWith('libro-diario-') || !texto.startsWith('﻿Fecha;Comprobante;Descripción;Cuenta;')) throw new Error(texto)
      if (!texto.includes(';CE-1;Recibo de la energía;513595;Otros servicios;;90000;0;') || !texto.includes(';CE-1;Recibo de la energía;110505;Caja general;;0;90000;')) throw new Error(texto)
      await p.getByRole('tab', { name: 'Libros' }).click()
      ;[d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar balance' }).click()])
      texto = (await fs.readFile(await d.path())).toString('utf8')
      if (!texto.includes('513595;Otros servicios;0;90000;0;90000') || !texto.includes('110505;Caja general;0;0;90000;-90000')) throw new Error(texto)
      await p.getByRole('button', { name: '513595 Otros servicios' }).click()
      ;[d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar auxiliar' }).click()])
      texto = (await fs.readFile(await d.path())).toString('utf8')
      if (!d.suggestedFilename().startsWith('auxiliar-513595-') || !texto.includes(';CE-1;Recibo de la energía;513595 Otros servicios;;90000;0;90000')) throw new Error(texto)
    })
    await p.screenshot({ path: `${CAPTURAS}/28-contabilidad-contadora.png` })
    await verificar('ui:cont-02 no tiene ninguna acción de escritura', async () => {
      const antes = escrituras.length
      await p.getByRole('tab', { name: 'Comprobantes' }).click()
      for (const b of ['Aporte de capital', 'Asiento a mano']) if (await p.getByRole('button', { name: b }).count()) throw new Error(`ve ${b}`)
      await p.getByRole('tab', { name: 'Terceros' }).click()
      await visible(p, 'Restaurante Pargo Rojo')
      if (await p.getByRole('button', { name: 'Nuevo tercero' }).count()) throw new Error('puede crear terceros')
      await p.getByRole('tab', { name: 'Configuración' }).click()
      if (await p.getByRole('button', { name: /Reiniciar|Iniciar la contabilidad oficial/ }).count()) throw new Error('puede reiniciar')
      await p.getByRole('button', { name: 'A qué cuenta va cada cosa' }).click()
      await visible(p, '140505 · Materias primas')
      if (await p.getByRole('combobox').count()) throw new Error('puede cambiar cuentas')
      await p.getByRole('button', { name: 'Catálogo de cuentas' }).click()
      for (const b of ['Cargar catálogo', 'Nueva cuenta']) if (await p.getByRole('button', { name: b, exact: true }).count()) throw new Error(`ve ${b}`)
      await p.getByRole('button', { name: 'Reglas' }).click()
      await visible(p, 'Pago de un pedido')
      if (await p.getByRole('switch').count()) throw new Error('puede cambiar reglas')
      const nuevas = escrituras.slice(antes).filter((e) => !['mapa_contable', 'informe_balance_prueba', 'informe_auxiliar', 'lista_arranque', 'apertura'].includes(e.tabla))
      if (nuevas.length) throw new Error(JSON.stringify(nuevas))
    })
    await contexto.close()
  }

  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'caja@monet.test')
    await p.getByRole('heading', { name: /Sofía/ }).waitFor({ timeout: 5000 })
    await verificar('ui:cont-03 la operadora no ve Contabilidad ni puede abrirla', async () => {
      await p.getByRole('button', { name: 'Más' }).click()
      await p.getByRole('link', { name: 'Mi cuenta' }).waitFor()
      if (await p.getByRole('link', { name: 'Contabilidad' }).count()) throw new Error('ve Contabilidad en el menú')
      await p.keyboard.press('Escape')
      await p.goto(`${BASE}/contabilidad`)
      await visible(p, 'No tienes acceso a esta sección')
    })
    await verificar('ui:cont-03 registra sin ver débitos ni créditos, y sin la categoría de ferias', async () => {
      await p.goto(`${BASE}/finanzas`)
      await p.getByRole('button', { name: 'Ingreso', exact: true }).click()
      await p.getByLabel('Categoría', { exact: true }).click()
      const opciones = await p.getByRole('listbox').getByRole('option').allTextContents()
      if (opciones.join('|') !== 'Otros ingresos') throw new Error(opciones.join('|'))
      await p.getByRole('listbox').getByRole('option', { name: 'Otros ingresos' }).click()
      for (const t of [/d[ée]bito/i, /cr[ée]dito/i, /comprobante [A-Z]{2}-/]) await noVisible(p, t)
    })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 2: caja y bancos
  // =========================================================================
  {
    const contexto = await navegador.newContext({ ...movil, acceptDownloads: true })
    const { db, escrituras } = await simularSupabase(contexto)
    const p = await contexto.newPage()
    const foto = { name: 'consignacion.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('foto del recibo') }
    const salir = async () => {
      await p.goto(`${BASE}/cuenta`)
      await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
      await p.waitForURL(/\/ingresar/)
    }
    const tarjeta = (nombre) => p.getByRole('group', { name: 'Cuentas' }).getByRole('button', { name: nombre })
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    // Plata que entró a la caja hace cinco días y sigue ahí.
    await p.goto(`${BASE}/finanzas`)
    await p.getByRole('button', { name: 'Ingreso', exact: true }).click()
    await p.getByLabel('Valor', { exact: true }).fill('200000')
    await p.getByLabel('Concepto', { exact: true }).fill('Venta de mostrador')
    await p.getByLabel('Fecha', { exact: true }).fill(haceDias(5))
    await p.getByLabel('Categoría', { exact: true }).click()
    await p.getByRole('listbox').getByRole('option', { name: 'Otros ingresos' }).click()
    await p.getByLabel('Método de pago').click()
    await p.getByRole('listbox').getByRole('option', { name: 'Efectivo' }).click()
    await p.getByRole('button', { name: 'Revisar' }).click()
    await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
    await visible(p, /Ingreso guardado/)

    await verificar('ui:tes-01 Inicio avisa el efectivo que lleva más de 3 días sin consignar', async () => {
      await p.goto(`${BASE}/`)
      await visible(p, 'Efectivo sin consignar')
      await visible(p, /Hay \$\s?200\.000 que llevan más de 3 días en la caja\./)
    })
    await p.screenshot({ path: `${CAPTURAS}/29-inicio-efectivo-sin-consignar-movil.png`, fullPage: true })
    await verificar('ui:tes-01 el aviso lleva a Caja y bancos, con el saldo de cada cuenta', async () => {
      await p.getByRole('link', { name: 'Consignar' }).click()
      await p.waitForURL(/\/finanzas\?vista=caja/)
      await tarjeta(/Caja menor \(efectivo\)\s*\$\s?200\.000/).waitFor()
      await tarjeta(/Banco\s*\$\s?0/).waitFor()
      await visible(p, /\$\s?200\.000 llevan más de 3 días sin consignar/)
      await visible(p, 'Venta de mostrador')
      for (const t of [/d[ée]bito/i, /cr[ée]dito/i]) await noVisible(p, t)
    })
    await verificar('ui:tes-01 consignación con foto: baja la caja, sube el banco y queda el comprobante', async () => {
      await p.getByRole('button', { name: 'Consignar', exact: true }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Consignar al banco').first().waitFor()
      await hoja.getByText(/En Caja menor \(efectivo\) hay \$\s?200\.000 según lo registrado\./).waitFor()
      await hoja.getByRole('button', { name: 'Revisar' }).click()
      await hoja.getByText('Escribe el valor.').waitFor()
      await hoja.getByLabel('Valor', { exact: true }).fill('150000')
      await hoja.locator('input[type=file]').setInputFiles(foto)
      await hoja.getByText('consignacion.jpg').waitFor()
      await hoja.getByRole('button', { name: 'Revisar' }).click()
      const confirmar = p.getByRole('alertdialog')
      await confirmar.getByText('¿Registrar esta consignación?').waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/30-confirmar-consignacion-movil.png` })
      await confirmar.getByRole('button', { name: 'Guardar y subir soporte' }).click()
      await visible(p, /Listo: consignación de \$\s?150\.000, de Caja menor \(efectivo\) a Banco\./)
      await tarjeta(/Caja menor \(efectivo\)\s*\$\s?50\.000/).waitFor()
      await tarjeta(/Banco\s*\$\s?150\.000/).waitFor()
      await visible(p, 'Consignación de Caja menor (efectivo) a Banco')
      const traslado = escrituras.find((e) => e.tabla === 'registrar_traslado')
      if (traslado?.cuerpo.p_origen_id !== 1 || traslado.cuerpo.p_destino_id !== 2 || traslado.cuerpo.p_valor !== 150000 || !traslado.cuerpo.p_client_uuid) {
        throw new Error(JSON.stringify(traslado?.cuerpo))
      }
      const subida = escrituras.find((e) => e.metodo === 'UPLOAD')
      const enlace = escrituras.find((e) => e.tabla === 'adjuntar_soporte_traslado')
      if (!subida || enlace?.cuerpo.p_path !== subida.cuerpo.ruta || db.traslados_tesoreria[0].soporte_path !== subida.cuerpo.ruta) throw new Error(JSON.stringify(enlace))
      const tr = db.comprobantes.find((c) => c.tipo === 'TR')
      const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === tr?.id)
      if (tr?.numero !== 1 || lineas.length !== 2 || lineas[0].debito !== 150000 || lineas[1].credito !== 150000) throw new Error(JSON.stringify({ tr, lineas }))
    })
    await p.screenshot({ path: `${CAPTURAS}/31-caja-y-bancos-movil.png`, fullPage: true })
    await verificar('ui:tes-01 la consignación se abre con su soporte; el banco muestra lo que entró', async () => {
      await p.getByRole('button', { name: /Consignación de Caja menor/ }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByRole('heading', { name: 'Consignación' }).waitFor()
      const [pestana] = await Promise.all([contexto.waitForEvent('page'), hoja.getByRole('button', { name: 'Ver soporte' }).click()])
      await pestana.waitForURL(/\/storage\/v1\/object\/sign\/comprobantes\/.+\?token=/)
      await pestana.close()
      await p.keyboard.press('Escape')
      await tarjeta(/Banco/).click()
      await p.getByRole('heading', { name: 'Movimientos de Banco' }).waitFor()
      await p.getByRole('list', { name: 'Movimientos' }).getByText(/\+\$\s?150\.000/).waitFor()
      const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar movimientos' }).click()])
      const texto = (await (await import('node:fs/promises')).readFile(await d.path())).toString('utf8')
      if (!d.suggestedFilename().startsWith('monet-banco-') || !texto.includes('Fecha;Descripción;Entra;Sale;Saldo;Comprobante') || !texto.includes(';150000;0;150000;TR-1')) {
        throw new Error(texto)
      }
    })
    await verificar('ui:tes-01 el fondo que se deja en caja no cuenta para el aviso', async () => {
      await visible(p, /\$\s?50\.000 llevan más de 3 días sin consignar/)
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Caja y bancos' }).click()
      await p.getByLabel('Fondo que se deja en caja').fill('50000')
      await p.getByLabel('Días máximos en caja').fill('4')
      await p.getByRole('button', { name: 'Guardar', exact: true }).click()
      await esperar(() => db.ajustes_contables[0].fondo_caja === 50000 && db.ajustes_contables[0].dias_max_efectivo === 4)
      await p.goto(`${BASE}/`)
      await visible(p, 'Efectivo en caja')
      await noVisible(p, 'Efectivo sin consignar')
    })
    await verificar('ui:tes-01 dos cajas o bancos no pueden compartir cuenta contable', async () => {
      const r = await p.evaluate(async (url) => {
        const res = await fetch(`${url}/rest/v1/cuentas_tesoreria`, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ nombre: 'Otra caja', tipo: 'caja', cuenta_id: 8, orden: 30, activo: true }) })
        return res.json()
      }, 'https://monet-prueba.supabase.co')
      if (!/ya la usa otra caja o banco/.test(r.message ?? '')) throw new Error(JSON.stringify(r))
    })

    await verificar('ui:tes-02 contar la caja: dice cuánto falta y lo deja registrado', async () => {
      await p.goto(`${BASE}/finanzas?vista=caja`)
      await p.getByRole('button', { name: 'Contar la caja' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Según lo registrado debería haber').waitFor()
      await hoja.getByText(/^\$\s?50\.000$/).waitFor()
      await hoja.getByLabel('Plata que contaste').fill('48000')
      await hoja.getByText(/Faltan \$\s?2\.000/).waitFor()
      await p.screenshot({ path: `${CAPTURAS}/32-contar-la-caja-movil.png` })
      await hoja.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText(/queda registrada como faltante/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar conteo' }).click()
      await visible(p, /Conteo guardado\. Faltan \$\s?2\.000\./)
      await tarjeta(/Caja menor \(efectivo\)\s*\$\s?48\.000/).waitFor()
      await visible(p, 'Faltante al contar Caja menor (efectivo)')
      const aj = db.comprobantes.find((c) => c.tipo === 'AJ')
      const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === aj?.id)
      const faltantes = db.cuentas_contables.find((c) => c.codigo === '539595').id
      if (aj?.numero !== 1 || lineas[0].cuenta_id !== faltantes || lineas[0].debito !== 2000 || lineas[1].credito !== 2000) throw new Error(JSON.stringify({ aj, lineas }))
      if (db.arqueos_caja[0].esperado !== 50000 || db.arqueos_caja[0].diferencia !== -2000) throw new Error(JSON.stringify(db.arqueos_caja))
    })
    await verificar('ui:tes-02 si cuadra no se registra ninguna diferencia', async () => {
      await p.getByRole('button', { name: 'Contar la caja' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Plata que contaste').fill('48000')
      await hoja.getByText('Cuadra', { exact: true }).waitFor()
      await hoja.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar conteo' }).click()
      await visible(p, 'Conteo guardado. Cuadra.')
      if (db.arqueos_caja.length !== 2 || db.comprobantes.filter((c) => c.tipo === 'AJ').length !== 1) throw new Error('quedó un ajuste de más')
    })

    await salir()
    await ingresar(p, 'caja@monet.test')
    await p.getByRole('heading', { name: /Sofía/ }).waitFor({ timeout: 5000 })
    await verificar('ui:tes-04 la operadora ve la caja en Inicio y no ve el banco', async () => {
      await visible(p, 'Efectivo en caja')
      await visible(p, /\$\s?48\.000/)
      await noVisible(p, 'Aún no tienes secciones habilitadas')
      await p.getByRole('link', { name: 'Caja y bancos' }).click()
      await p.waitForURL(/\/finanzas\?vista=caja/)
      await tarjeta(/Caja menor \(efectivo\)\s*\$\s?48\.000/).waitFor()
      if (await tarjeta(/Banco/).count()) throw new Error('la operadora ve el saldo del banco')
      await visible(p, 'El banco lo ve la administración.')
      await visible(p, 'Consignación de Caja menor (efectivo) a Banco')
      for (const t of [/d[ée]bito/i, /cr[ée]dito/i, /TR-1/, /AJ-1/]) await noVisible(p, t)
    })
    await p.screenshot({ path: `${CAPTURAS}/33-caja-operadora-movil.png`, fullPage: true })
    await verificar('ui:tes-04 la operadora consigna desde la caja, pero no registra retiros del banco', async () => {
      await p.getByRole('button', { name: 'Consignar', exact: true }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Sale de').waitFor()
      if (await hoja.getByRole('button', { name: 'Sacar del banco para la caja' }).count()) throw new Error('puede registrar retiros del banco')
      await hoja.getByLabel('Valor', { exact: true }).fill('60000')
      await hoja.getByText(/Es más de lo que la app dice que hay/).waitFor()
      await hoja.getByLabel('Valor', { exact: true }).fill('8000')
      await hoja.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, /Listo: consignación de \$\s?8\.000/)
      await tarjeta(/Caja menor \(efectivo\)\s*\$\s?40\.000/).waitFor()
      const r = await p.evaluate(async (url) => {
        const res = await fetch(`${url}/rest/v1/rpc/registrar_traslado`, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ p_origen_id: 2, p_destino_id: 1, p_valor: 1000, p_client_uuid: 'retiro-1' }) })
        return res.json()
      }, 'https://monet-prueba.supabase.co')
      if (!/Solo puedes registrar plata que sale de la caja/.test(r.message ?? '')) throw new Error(JSON.stringify(r))
    })

    await salir()
    await ingresar(p, 'contadora@monet.test')
    await verificar('ui:tes-04 la contadora ve caja y banco en Libros, sin poder registrar', async () => {
      await p.waitForURL(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Libros' }).click()
      await p.getByRole('button', { name: 'Caja y bancos' }).click()
      await tarjeta(/Caja menor \(efectivo\)\s*\$\s?40\.000/).waitFor()
      await tarjeta(/Banco\s*\$\s?158\.000/).waitFor()
      await visible(p, /TR-1/)
      for (const b of ['Consignar', 'Contar la caja']) if (await p.getByRole('button', { name: b, exact: true }).count()) throw new Error(`ve ${b}`)
      await p.getByRole('button', { name: /Consignación de Caja menor/ }).first().click()
      const hoja = p.getByRole('dialog')
      await hoja.getByRole('heading', { name: 'Consignación' }).waitFor()
      if (await hoja.getByRole('button', { name: 'Anular' }).count()) throw new Error('puede anular')
    })
    await p.screenshot({ path: `${CAPTURAS}/34-caja-y-bancos-contadora-movil.png`, fullPage: true })
    await contexto.close()
  }

  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, escritorio)
    sembrarEvento(db)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await p.goto(`${BASE}/ferias/1`)
    // Una venta de dos unidades en efectivo.
    await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
    await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
    await p.getByRole('button', { name: /Cobrar \$\s?16\.000/ }).click()
    await p.getByText('Guardada', { exact: true }).first().waitFor({ timeout: 20000 })
    await esperar(() => db.evento_ventas.length === 1)
    db.evento_ventas.forEach((v) => { if (v.metodo_pago_id !== 1) throw new Error('la venta de prueba no quedó en efectivo') })

    await verificar('ui:tes-03 la venta de feria en efectivo entra a la caja con su comprobante', async () => {
      const ve = db.comprobantes.filter((c) => c.tipo === 'VE')
      if (ve.length !== 1 || db.cola_contable.some((i) => i.estado !== 'contabilizado')) throw new Error(JSON.stringify(db.cola_contable))
      await p.goto(`${BASE}/finanzas?vista=caja`)
      await p.getByRole('group', { name: 'Cuentas' }).getByRole('button', { name: /Caja menor \(efectivo\)\s*\$\s?16\.000/ }).waitFor()
      await p.getByRole('link', { name: /Ventas en feria · Feria del Llano/ }).click()
      await p.waitForURL(/\/ferias\/1$/)
    })
    await verificar('ui:tes-03 no se puede cerrar la feria sin contar el efectivo', async () => {
      const r = await p.evaluate(async (url) => {
        const res = await fetch(`${url}/rest/v1/eventos?id=eq.1`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ estado: 'cerrado' }) })
        return res.json()
      }, 'https://monet-prueba.supabase.co')
      if (!/Cuenta la plata para poder cerrarla/.test(r.message ?? '')) throw new Error(JSON.stringify(r))
      await p.getByRole('button', { name: 'Cerrar evento' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Ventas en efectivo').waitFor()
      await hoja.getByText(/^\$\s?16\.000$/).first().waitFor()
      if (!(await hoja.getByRole('button', { name: 'Cerrar evento' }).isDisabled())) throw new Error('deja cerrar sin contar')
    })
    await verificar('ui:tes-03 cerrar con conteo: descuenta la base y dice cuánto falta', async () => {
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Base con la que empezaste').fill('50000')
      await hoja.getByLabel('Efectivo que contaste').fill('65000')
      await hoja.getByText(/Faltan \$\s?1\.000/).waitFor()
      await p.screenshot({ path: `${CAPTURAS}/35-cerrar-feria-con-conteo-escritorio.png` })
      await hoja.getByRole('button', { name: 'Cerrar evento' }).click()
      await visible(p, /Evento cerrado\. Faltan \$\s?1\.000\./)
      const cierre = escrituras.find((e) => e.tabla === 'cerrar_evento')
      if (cierre?.cuerpo.p_contado !== 65000 || cierre.cuerpo.p_base !== 50000 || cierre.cuerpo.p_esperado !== 16000) throw new Error(JSON.stringify(cierre?.cuerpo))
      if (db.eventos[0].estado !== 'cerrado' || db.arqueos_caja[0]?.diferencia !== -1000) throw new Error(JSON.stringify(db.arqueos_caja))
      if (!db.comprobantes.some((c) => c.tipo === 'AJ' && /Faltante al contar el efectivo de la feria «Feria del Llano»/.test(c.descripcion))) throw new Error('no quedó el ajuste')
      await p.getByRole('button', { name: 'Reabrir evento' }).waitFor()
      await p.getByRole('tab', { name: 'Cuadre' }).click()
      await p.getByRole('tabpanel').getByText('Conteo de efectivo al cerrar').waitFor()
      await p.getByRole('tabpanel').getByText(/Faltan \$\s?1\.000/).waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/36-cuadre-feria-escritorio.png` })
    await verificar('ui:tes-03 reabrir la feria deshace el conteo', async () => {
      await p.getByRole('button', { name: 'Reabrir evento' }).click()
      await p.getByRole('alertdialog').getByText(/El conteo de efectivo se borra/).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Confirmar' }).click()
      await visible(p, 'Evento: en curso.')
      if (db.arqueos_caja.length !== 0) throw new Error('el conteo sigue ahí')
      const caja = db.cuentas_contables.find((c) => c.codigo === '110505').id
      const saldo = db.comprobante_lineas.filter((l) => l.cuenta_id === caja).reduce((t, l) => t + l.debito - l.credito, 0)
      if (saldo !== 16000) throw new Error(`la caja quedó en ${saldo}`)
    })
    await verificar('ui:tes-03 una feria sin efectivo se cierra sin contar', async () => {
      db.evento_ventas.forEach((v) => { v.metodo_pago_id = 2 })
      await p.getByRole('button', { name: 'Cerrar evento' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText(/no tuvo ventas ni gastos en efectivo/).waitFor()
      await hoja.getByRole('button', { name: 'Cerrar evento' }).click()
      await visible(p, 'Evento cerrado.')
      if (db.arqueos_caja.length !== 0 || db.eventos[0].estado !== 'cerrado') throw new Error('cerró mal')
    })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 3a: compras a proveedores
  // =========================================================================
  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, movil)
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'
    const foto = { name: 'factura-lacteos.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 factura') }
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const existenciaDe = (nombre) => {
      const id = db.insumos.find((i) => i.nombre === nombre).id
      return db.movimientos_inventario.filter((m) => m.insumo_id === id).reduce((t, m) => t + m.cantidad, 0)
    }
    const elegir = async (etiqueta, buscar, texto, opcion = texto) => {
      await p.getByLabel(etiqueta, { exact: true }).last().click()
      await p.getByPlaceholder(buscar).fill(texto)
      await p.getByRole('option', { name: opcion }).click()
    }

    await ingresar(p, 'compras@monet.test')
    await p.getByRole('heading', { name: /Camila/ }).waitFor({ timeout: 5000 })
    await verificar('ui:com-01 con el permiso Compras se ve la sección y nada de contabilidad', async () => {
      const barra = p.getByRole('navigation', { name: 'Secciones' }).last()
      await barra.getByText('Compras', { exact: true }).waitFor()
      await visible(p, 'Por pagar a proveedores')
      await p.goto(`${BASE}/contabilidad`)
      await visible(p, 'No tienes acceso a esta sección')
      await p.goto(`${BASE}/compras`)
      await visible(p, 'No le debes a ningún proveedor')
    })
    await verificar('ui:com-01 una compra con dos insumos se registra en una sola captura', async () => {
      await p.getByRole('link', { name: 'Registrar compra' }).first().click()
      await visible(p, '¿A quién le compraste?')
      // Proveedor nuevo, creado ahí mismo.
      await elegir('Proveedor', 'Buscar proveedor', 'Lácteos del Valle', 'Crear «Lácteos del Valle»')
      await p.getByRole('dialog').getByLabel('Número').fill('900123456')
      await p.getByRole('button', { name: 'Guardar proveedor' }).click()
      await visible(p, 'Proveedor guardado: Lácteos del Valle.')
      await p.getByRole('combobox', { name: 'Proveedor' }).filter({ hasText: 'Lácteos del Valle' }).waitFor()
      await p.getByLabel('Número (opcional)').fill('FE-1021')
      await p.locator('form input[type=file]').setInputFiles(foto)
      await visible(p, 'factura-lacteos.pdf')
      await pasoCompra(p, 2)
      // Ítem 1: un ingrediente que ya existe, comprado en kilos.
      await elegir('Qué', 'Buscar ingrediente o empaque', 'Arequipe')
      await p.getByLabel('Cantidad', { exact: true }).last().fill('5')
      await p.getByLabel('Valor pagado (con IVA)').last().fill('90000')
      await visible(p, /Sale a \$\s?18\.000 por kg/)
      // Ítem 2: un empaque que no existía.
      await p.getByRole('button', { name: 'Agregar ingrediente o empaque' }).click()
      await elegir('Qué', 'Buscar ingrediente o empaque', 'Vasos 4 oz', 'Crear «Vasos 4 oz»')
      await p.getByRole('dialog').getByRole('button', { name: 'Empaque' }).click()
      await p.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click()
      await visible(p, 'Guardado: Vasos 4 oz.')
      await p.getByRole('combobox', { name: 'Qué' }).filter({ hasText: 'Vasos 4 oz' }).waitFor()
      await p.getByLabel('Cantidad', { exact: true }).last().fill('100')
      await p.getByLabel('Valor pagado (con IVA)').last().fill('20000')
      await visible(p, /Sale a \$\s?200 por unidad/)
      await p.getByLabel('Total de la compra').getByText(/\$\s?110\.000/).waitFor()
      await p.screenshot({ path: `${CAPTURAS}/37-registrar-compra-movil.png`, fullPage: true })
      await revisarCompra(p)
      const resumen = p.getByRole('alertdialog')
      await resumen.getByText('Arequipe, Vasos 4 oz').waitFor()
      await resumen.getByText(/\$\s?110\.000 · Efectivo/).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/38-confirmar-compra-movil.png` })
      await resumen.getByRole('button', { name: 'Guardar y subir soporte' }).click()
      await visible(p, /Compra guardada y pagada: \$\s?110\.000\./)
      await p.waitForURL(`${BASE}/compras/1`)
      await visible(p, 'Compra #1')
      await visible(p, 'Pagada por completo.')
      await p.getByRole('button', { name: 'Ver soporte' }).waitFor()
    })
    await verificar('ui:com-01 entra al inventario en la unidad base y queda contabilizada (CO y CE)', async () => {
      if (escrituras.filter((e) => e.tabla === 'registrar_compra').length !== 1) throw new Error('más de una captura')
      if (existenciaDe('Arequipe') !== 5000 || existenciaDe('Vasos 4 oz') !== 100) throw new Error(`existencias ${existenciaDe('Arequipe')} / ${existenciaDe('Vasos 4 oz')}`)
      const tipos = db.comprobantes.map((c) => `${c.tipo}-${c.numero}`).join(',')
      if (tipos !== 'CO-1,CE-1') throw new Error(tipos)
      if (saldoDe('140505') !== 90000 || saldoDe('145505') !== 20000 || saldoDe('220505') !== 0 || saldoDe('110505') !== -110000) {
        throw new Error(`saldos ${saldoDe('140505')} ${saldoDe('145505')} ${saldoDe('220505')} ${saldoDe('110505')}`)
      }
      const proveedor = db.terceros.find((t) => t.nombre === 'Lácteos del Valle')
      if (!proveedor?.es_proveedor || proveedor.numero_documento !== '900123456') throw new Error(JSON.stringify(proveedor))
      if (!db.comprobante_lineas.some((l) => l.tercero_id === proveedor.id && l.credito === 110000)) throw new Error('falta el tercero en proveedores')
      if (!db.compras[0].soporte_path?.startsWith('00000000-0000-0000-0000-0000000000d7/')) throw new Error(`soporte ${db.compras[0].soporte_path}`)
      // Quien registra compras no ve comprobantes contables ni puede anular.
      await noVisible(p, 'CO-1')
      if (await p.getByRole('button', { name: 'Anular compra' }).count()) throw new Error('puede anular')
    })
    await p.screenshot({ path: `${CAPTURAS}/39-detalle-compra-movil.png`, fullPage: true })

    await verificar('ui:com-03 un proveedor ya usado ofrece sus ítems con el último precio', async () => {
      await p.goto(`${BASE}/compras/nueva`)
      await elegir('Proveedor', 'Buscar proveedor', 'Lácteos', 'Lácteos del Valle')
      await pasoCompra(p, 2)
      await visible(p, 'Lo que le has comprado a Lácteos del Valle')
      const sugeridos = p.getByRole('group', { name: 'Comprado antes a este proveedor' })
      await sugeridos.getByRole('button', { name: /Vasos 4 oz.*\$\s?200 por unidad/ }).waitFor()
      await sugeridos.getByRole('button', { name: /Arequipe.*\$\s?18\.000 por kg/ }).click()
      // Llega con la misma cantidad y unidad; solo falta lo que se pagó esta vez.
      await p.getByRole('combobox', { name: 'Qué' }).filter({ hasText: 'Arequipe' }).waitFor()
      await visible(p, /La última vez: \$\s?18\.000 por kg/)
      await p.getByLabel('Valor pagado (con IVA)').fill('100000')
      await visible(p, /Sale a \$\s?20\.000 por kg/)
      await visible(p, 'ahora más caro')
      if (await sugeridos.getByRole('button', { name: /Arequipe/ }).count()) throw new Error('sigue ofreciendo lo ya agregado')
    })
    await verificar('ui:com-10 una compra a crédito queda por pagar', async () => {
      await pasoCompra(p, 3)
      await p.getByRole('button', { name: 'Todavía no' }).click()
      await visible(p, /Queda por pagar \$\s?100\.000/)
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText('Todavía no').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar compra' }).click()
      await visible(p, /Quedan por pagar \$\s?100\.000 a Lácteos del Valle\./)
      await p.waitForURL(`${BASE}/compras/2`)
      await visible(p, /Por pagar: \$\s?100\.000/)
      if (saldoDe('220505') !== -100000 || existenciaDe('Arequipe') !== 10000) throw new Error(`proveedores ${saldoDe('220505')}, arequipe ${existenciaDe('Arequipe')}`)
      await p.goto(`${BASE}/compras`)
      await visible(p, 'Le debes a…')
      await p.getByRole('list', { name: 'Por pagar a proveedores' }).getByText(/\$\s?100\.000/).waitFor()
      await p.getByRole('list', { name: 'Compras' }).getByText('Por pagar', { exact: true }).waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/40-compras-por-pagar-movil.png`, fullPage: true })
    await verificar('ui:com-10 el pago se registra después, por partes, y no deja pagar de más', async () => {
      await p.goto(`${BASE}/`)
      await visible(p, 'Por pagar a proveedores')
      await p.getByText(/\$\s?100\.000 en total/).waitFor()
      await p.goto(`${BASE}/compras/2`)
      await p.getByRole('button', { name: 'Registrar pago' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('¿Cuánto pagaste?').fill('150000')
      await hoja.getByRole('button', { name: 'Guardar pago' }).click()
      await hoja.getByText(/Es más de lo que se debe/).waitFor()
      await hoja.getByLabel('¿Cuánto pagaste?').fill('40000')
      await hoja.getByText(/Quedarían por pagar \$\s?60\.000/).waitFor()
      // Avisa sin bloquear y sin decirle el saldo a quien no lo puede ver.
      await hoja.getByText('Con este pago, Caja menor (efectivo) queda en negativo según lo registrado.', { exact: false }).waitFor()
      if (await hoja.getByText(/En Caja menor \(efectivo\) hay/).count()) throw new Error('le muestra el saldo a quien solo tiene Compras')
      await hoja.getByRole('button', { name: 'Guardar pago' }).click()
      await visible(p, /Pago guardado\. Quedan por pagar \$\s?60\.000\./)
      await visible(p, 'Pagada en parte')
      await p.getByRole('button', { name: 'Registrar pago' }).click()
      await hoja.getByLabel('¿Con qué pagaste?').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transferencia' }).click()
      await hoja.getByRole('button', { name: 'Guardar pago' }).click()
      await visible(p, 'Pago guardado. La compra quedó pagada.')
      await visible(p, 'Pagada por completo.')
      if (await p.getByRole('button', { name: 'Registrar pago' }).count()) throw new Error('deja pagar una compra ya pagada')
      if (saldoDe('220505') !== 0 || saldoDe('110505') !== -150000 || saldoDe('111005') !== -60000) {
        throw new Error(`saldos ${saldoDe('220505')} ${saldoDe('110505')} ${saldoDe('111005')}`)
      }
      await p.goto(`${BASE}/compras`)
      await visible(p, 'No le debes a ningún proveedor')
    })

    // La administración revisa, usa el precio y anula.
    await p.goto(`${BASE}/cuenta`)
    await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
    await p.waitForURL(/\/ingresar/)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:com-10 los pagos de compras se ven en Ingresos y gastos y en la caja', async () => {
      await p.goto(`${BASE}/finanzas`)
      await p.getByRole('link', { name: /Pago de compra · Lácteos del Valle/ }).first().waitFor()
      await visible(p, /Los gastos incluyen \$\s?210\.000 pagados a proveedores/)
      await p.getByRole('tab', { name: 'Caja y bancos' }).click()
      await p.getByText(/Pago de la compra #1 · Lácteos del Valle/).first().waitFor()
      await p.getByRole('link', { name: /Pago de la compra #1/ }).first().click()
      await p.waitForURL(`${BASE}/compras/1`)
      await visible(p, 'CO-1')
    })
    await verificar('ui:com-13 avisa cuando un gasto deja la caja en negativo, y el saldo negativo no se parte', async () => {
      await p.goto(`${BASE}/finanzas`)
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Valor').fill('5000')
      await hoja.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Efectivo' }).click()
      await hoja.getByText(/En Caja menor \(efectivo\) hay −\$\s?150\.000 según lo registrado: con este pago queda en negativo\./).waitFor()
      await p.keyboard.press('Escape')
      await p.getByRole('tab', { name: 'Caja y bancos' }).click()
      await p.getByRole('list', { name: 'Movimientos' }).getByText(/Saldo −\$\s?150\.000/).first().waitFor()
    })
    await verificar('ui:com-03 el insumo queda con el costo de su última compra, sin que nadie lo escriba', async () => {
      await p.goto(`${BASE}/productos?vista=insumos`)
      await p.getByRole('button', { name: /^Arequipe/ }).click()
      await visible(p, /Es el de la última compra: \$\s?20\.000 por kg/)
      await visible(p, /Se actualiza solo con cada compra\./)
      // El campo se llena un instante después de abrir: se espera el valor antes de juzgarlo.
      let costo = ''
      for (let k = 0; k < 30 && !/^20(,0+)?$/.test(costo); k++) {
        costo = await p.getByLabel('Costo por gramo').inputValue()
        if (!/^20(,0+)?$/.test(costo)) await p.waitForTimeout(100)
      }
      if (!/^20(,0+)?$/.test(costo)) throw new Error(costo)
      if (!(await p.getByLabel('Costo por gramo').isDisabled())) throw new Error('el costo de un insumo ya comprado se puede escribir a mano')
      if (await p.getByRole('button', { name: 'Usar este costo' }).count()) throw new Error('sigue pidiendo decidir el costo')
      await p.keyboard.press('Escape')
    })
    await verificar('ui:com-12 anular pide el motivo, saca el inventario y reversa los comprobantes', async () => {
      await p.goto(`${BASE}/compras/1`)
      await p.getByRole('button', { name: 'Anular compra' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText(/vuelven a la caja o al banco/).waitFor()
      await dialogo.getByRole('button', { name: 'Anular' }).click()
      await dialogo.getByText('Escribe por qué se anula.').waitFor()
      await dialogo.getByLabel('¿Por qué se anula?').fill('Factura repetida')
      await p.screenshot({ path: `${CAPTURAS}/41-anular-compra-movil.png` })
      await dialogo.getByRole('button', { name: 'Anular' }).click()
      await visible(p, 'Compra anulada.')
      await visible(p, /Motivo: Factura repetida/)
      if (await p.getByRole('button', { name: 'Anular compra' }).count()) throw new Error('deja anular dos veces')
      if (existenciaDe('Arequipe') !== 5000 || existenciaDe('Vasos 4 oz') !== 0) throw new Error(`existencias ${existenciaDe('Arequipe')} / ${existenciaDe('Vasos 4 oz')}`)
      if (saldoDe('140505') !== 100000 || saldoDe('145505') !== 0 || saldoDe('220505') !== 0 || saldoDe('110505') !== -40000) {
        throw new Error(`saldos ${saldoDe('140505')} ${saldoDe('145505')} ${saldoDe('220505')} ${saldoDe('110505')}`)
      }
      if (db.compras[0].estado !== 'anulada' || db.compra_pagos[0].estado !== 'anulado') throw new Error('no quedó anulada')
      await p.goto(`${BASE}/compras`)
      await p.getByRole('button', { name: 'Todas' }).click()
      await p.getByRole('list', { name: 'Compras' }).getByText('Anulada', { exact: true }).waitFor()
    })
    await verificar('ui:com-12 el inventario enlaza cada entrada con su compra y se puede usar como base', async () => {
      await p.goto(`${BASE}/inventario?vista=movimientos`)
      await visible(p, 'Compra #1 anulada: Factura repetida')
      await p.getByRole('link', { name: 'Compra #2' }).first().click()
      await p.waitForURL(`${BASE}/compras/2`)
      await p.getByRole('link', { name: 'Usar como base de una compra nueva' }).click()
      await p.waitForURL(`${BASE}/compras/nueva?base=2`)
      await p.getByRole('combobox', { name: 'Proveedor' }).filter({ hasText: 'Lácteos del Valle' }).waitFor()
      await pasoCompra(p, 2)
      await p.getByRole('combobox', { name: 'Qué' }).filter({ hasText: 'Arequipe' }).waitFor()
    })
    await contexto.close()
  }

  {
    const { contexto, p, db } = await nuevoContexto(navegador, escritorio)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:com-01 Ajustes › Usuarios ofrece el permiso Compras', async () => {
      await p.goto(`${BASE}/ajustes`)
      await p.getByRole('tab', { name: 'Usuarios' }).click()
      await visible(p, 'Camila Compras')
    })
    await verificar('ui:com-01 Contabilidad muestra a qué cuenta de inventario entra lo comprado', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'A qué cuenta va cada cosa' }).click()
      await visible(p, 'Inventario: insumos, empaques y producto terminado')
      await p.getByRole('combobox', { name: 'Cuenta de Ingredientes (general)' }).filter({ hasText: '140505' }).waitFor()
      await p.getByRole('combobox', { name: 'Cuenta de Empaques (general)' }).filter({ hasText: '145505' }).waitFor()
      await p.getByRole('button', { name: 'Reglas' }).click()
      await visible(p, 'Compra a proveedor')
      await visible(p, 'La cuenta del equipo, de la retención, del impuesto de la venta o del inventario que se mueve')
    })
    await verificar('ui:com-01 la compra en escritorio', async () => {
      db.insumos.find((i) => i.nombre === 'Leche').unidad_base = 'ml'
      await p.goto(`${BASE}/compras/nueva`)
      await visible(p, '¿A quién le compraste?')
    })
    await p.screenshot({ path: `${CAPTURAS}/42-registrar-compra-escritorio.png`, fullPage: true })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 3b: impuestos y avisos en Compras
  // =========================================================================
  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, movil)
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'
    const rut = { name: 'rut-don-jairo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 rut') }
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const elegir = async (etiqueta, buscar, texto, opcion = texto) => {
      await p.getByLabel(etiqueta, { exact: true }).last().click()
      await p.getByPlaceholder(buscar).fill(texto)
      await p.getByRole('option', { name: opcion }).click()
    }
    const jairo = () => db.terceros.find((t) => t.nombre === 'Don Jairo')

    await ingresar(p, 'compras@monet.test')
    await p.getByRole('heading', { name: /Camila/ }).waitFor({ timeout: 5000 })
    await verificar('ui:com-02 el proveedor se crea con preguntas sencillas y avisa que no tiene RUT', async () => {
      await p.goto(`${BASE}/compras/nueva`)
      await elegir('Proveedor', 'Buscar proveedor', 'Don Jairo', 'Crear «Don Jairo»')
      const hoja = p.getByRole('dialog')
      await hoja.getByRole('group', { name: '¿Es una persona o una empresa?' }).getByRole('button', { name: 'Persona' }).click()
      await hoja.getByRole('group', { name: '¿Te da factura electrónica?' }).getByRole('button', { name: 'No', exact: true }).click()
      await p.screenshot({ path: `${CAPTURAS}/43-proveedor-nuevo-movil.png` })
      await hoja.getByRole('button', { name: 'Guardar proveedor' }).click()
      await visible(p, 'Proveedor guardado: Don Jairo.')
      const enviado = escrituras.find((e) => e.tabla === 'crear_proveedor').cuerpo.p_datos
      if (enviado.facturador_electronico !== false || enviado.tipo_persona !== 'natural' || enviado.declarante !== null) throw new Error(JSON.stringify(enviado))
      await p.getByRole('list', { name: 'Avisos del proveedor' }).getByText(/No tiene RUT guardado/).waitFor()
    })
    await verificar('ui:com-02 sin RUT la compra queda «no sirve para descontar impuestos» y sale en «Con pendientes»', async () => {
      await p.getByLabel('¿Qué te dieron?').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Tiquete o recibo de caja' }).click()
      await pasoCompra(p, 2)
      await elegir('Qué', 'Buscar ingrediente o empaque', 'Arequipe')
      await p.getByLabel('Cantidad', { exact: true }).last().fill('2')
      await p.getByLabel('Valor pagado (con IVA)').last().fill('40000')
      await pasoCompra(p, 3)
      await p.getByRole('button', { name: 'Todavía no' }).click()
      // El aviso aparece mientras se escribe, sin bloquear.
      await p.getByRole('list', { name: 'Avisos de la compra' }).getByText('No sirve para descontar impuestos: falta el RUT').waitFor()
      await p.getByRole('button', { name: 'Revisar' }).click()
      const resumen = p.getByRole('alertdialog')
      await resumen.getByText('No sirve para descontar impuestos: falta el RUT').waitFor()
      await resumen.getByRole('button', { name: 'Guardar compra' }).click()
      await p.waitForURL(`${BASE}/compras/1`)
      await visible(p, 'Para tener en cuenta')
      await visible(p, 'No sirve para descontar impuestos: falta el RUT')
      if (db.compras[0].avisos.join() !== 'falta_rut') throw new Error(db.compras[0].avisos.join())
      // Quien registra compras no marca el documento soporte.
      if (await p.getByRole('button', { name: 'Ya se hizo el documento soporte' }).count()) throw new Error('la operadora puede marcar el documento soporte')
      await p.screenshot({ path: `${CAPTURAS}/44-compra-con-aviso-movil.png`, fullPage: true })
      await p.goto(`${BASE}/compras`)
      await p.getByRole('button', { name: 'Con pendientes' }).click()
      const lista = p.getByRole('list', { name: 'Compras' })
      await lista.getByText('Don Jairo').waitFor()
      await lista.getByText('No sirve para descontar impuestos: falta el RUT').waitFor()
    })
    await p.screenshot({ path: `${CAPTURAS}/45-compras-con-pendientes-movil.png`, fullPage: true })
    await verificar('ui:com-02 al guardar el RUT la compra pasa a «Falta el documento soporte»', async () => {
      await p.goto(`${BASE}/compras/1`)
      await p.getByRole('button', { name: 'Completar datos de Don Jairo' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Número', { exact: true }).fill('1234567')
      await hoja.locator('input[type=file]').setInputFiles(rut)
      await hoja.getByText('rut-don-jairo.pdf').waitFor()
      await hoja.getByRole('button', { name: 'Guardar datos' }).click()
      await hoja.getByText('Escribe la fecha que trae el RUT.').waitFor()
      await hoja.getByLabel('Fecha que trae el RUT').fill(haceDias(30))
      await hoja.getByRole('button', { name: 'Guardar datos' }).click()
      await visible(p, 'Proveedor guardado: Don Jairo.')
      await visible(p, 'Falta el documento soporte')
      await noVisible(p, 'No sirve para descontar impuestos: falta el RUT')
      const t = jairo()
      if (t.numero_documento !== '1234567' || !t.rut_path?.startsWith('00000000-0000-0000-0000-0000000000d7/') || t.rut_fecha !== haceDias(30)) {
        throw new Error(JSON.stringify(t))
      }
      if (db.compras[0].avisos.join() !== 'pendiente_documento_soporte') throw new Error(db.compras[0].avisos.join())
    })

    // La administración marca el documento soporte y registra un equipo.
    await p.goto(`${BASE}/cuenta`)
    await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
    await p.waitForURL(/\/ingresar/)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:com-02 la administración marca «Ya se hizo el documento soporte» y deja de estar pendiente', async () => {
      await p.goto(`${BASE}/compras/1`)
      await p.getByRole('button', { name: 'Ya se hizo el documento soporte' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByLabel('Número del documento soporte').fill('DS-15')
      await dialogo.getByRole('button', { name: 'Sí, guardar' }).click()
      await visible(p, 'Documento soporte anotado.')
      await p.getByLabel('Impuestos de la compra').getByText('DS-15').waitFor()
      await noVisible(p, 'Falta el documento soporte')
      if (db.compras[0].avisos.length !== 0 || db.compras[0].documento_soporte_numero !== 'DS-15') throw new Error(JSON.stringify(db.compras[0]))
      await p.goto(`${BASE}/compras`)
      await p.getByRole('button', { name: 'Con pendientes' }).click()
      await visible(p, 'Ninguna compra tiene pendientes')
    })
    await verificar('ui:com-05 un equipo se registra en la compra: no entra al inventario ni al gasto', async () => {
      await p.goto(`${BASE}/compras/nueva`)
      await elegir('Proveedor', 'Buscar proveedor', 'Don Jairo')
      await pasoCompra(p, 2)
      await p.getByRole('button', { name: 'Agregar un equipo' }).click()
      await p.getByRole('button', { name: 'Quitar ítem 1' }).click()
      await p.getByLabel('Qué equipo').fill('Congelador horizontal')
      await p.getByLabel('Valor pagado (con IVA)').fill('2400000')
      await pasoCompra(p, 3)
      await p.getByRole('button', { name: 'Todavía no' }).click()
      await p.screenshot({ path: `${CAPTURAS}/46-compra-equipo-movil.png`, fullPage: true })
      await p.getByRole('button', { name: 'Revisar' }).click()
      const resumen = p.getByRole('alertdialog')
      await resumen.getByText('Congelador horizontal').waitFor()
      await resumen.getByRole('button', { name: 'Guardar compra' }).click()
      await p.waitForURL(`${BASE}/compras/2`)
      await p.getByRole('list', { name: 'Lo comprado' }).getByText('Congelador horizontal').waitFor()
      const equipo = db.activos_fijos[0]
      if (db.activos_fijos.length !== 1 || equipo.descripcion !== 'Congelador horizontal' || equipo.costo !== 2400000) throw new Error(JSON.stringify(db.activos_fijos))
      if (db.movimientos_inventario.some((x) => x.compra_id === 2)) throw new Error('el equipo entró al inventario')
      if (saldoDe('152005') !== 2400000 || saldoDe('220505') !== -2440000) throw new Error(`saldos ${saldoDe('152005')} ${saldoDe('220505')}`)
    })
    await verificar('ui:com-05 Contabilidad › Equipos lista el equipo con su compra', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Equipos' }).click()
      const lista = p.getByRole('list', { name: 'Equipos' })
      await lista.getByText('Congelador horizontal').waitFor()
      await lista.getByText(/\$\s?2\.400\.000/).waitFor()
      await lista.getByText(/Don Jairo · 152005 Maquinaria y equipo · Compra #2/).waitFor()
      await lista.getByText('Vida útil por definir').waitFor()
      await p.screenshot({ path: `${CAPTURAS}/47-equipos-movil.png`, fullPage: true })
      await lista.getByRole('link', { name: 'Compra #2' }).click()
      await p.waitForURL(`${BASE}/compras/2`)
    })
    await contexto.close()
  }

  {
    const { contexto, p, db, escrituras } = await nuevoContexto(navegador, escritorio)
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const elegir = async (etiqueta, buscar, texto, opcion = texto) => {
      await p.getByLabel(etiqueta, { exact: true }).last().click()
      await p.getByPlaceholder(buscar).fill(texto)
      await p.getByRole('option', { name: opcion }).click()
    }
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:com-04 Impuestos: las cifras llegan «por confirmar» y se definen el régimen, la UVT y la tarifa', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Impuestos' }).click()
      await visible(p, 'Régimen de la empresa')
      await visible(p, /no está confirmada: mientras tanto la app no propone retenciones/)
      await p.getByRole('group', { name: 'Régimen de la empresa' }).getByRole('button', { name: 'Ordinario' }).click()
      await visible(p, 'Guardado.')
      await p.getByRole('list', { name: 'UVT por año' }).getByRole('button', { name: 'Confirmar' }).click()
      await visible(p, /UVT de \d{4} confirmada\./)
      const tarifa = p.getByRole('listitem', { name: 'Compras · Proveedor que declara renta' })
      await tarifa.getByRole('button', { name: 'Confirmar' }).click()
      await visible(p, 'Tarifa confirmada: Compras · Proveedor que declara renta.')
      await tarifa.getByRole('button', { name: 'Quitar confirmación' }).waitFor()
      if (db.ajustes_tributarios[0].regimen_empresa !== 'ordinario' || !db.uvt[0].confirmado) throw new Error('no guardó el régimen o la UVT')
      if (db.tarifas_retencion.filter((t) => t.confirmado).length !== 1) throw new Error('confirmó más de una tarifa')
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/48-impuestos-escritorio.png`, fullPage: true })
    })
    await verificar('ui:com-04 la compra propone la retención: «Descuéntale… Págale…» y pregunta si se descontó', async () => {
      await p.goto(`${BASE}/compras/nueva`)
      await elegir('Proveedor', 'Buscar proveedor', 'Distribuidora Andina', 'Crear «Distribuidora Andina»')
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Número', { exact: true }).fill('900555111')
      await hoja.getByRole('group', { name: '¿Te da factura electrónica?' }).getByRole('button', { name: 'Sí', exact: true }).click()
      await hoja.getByRole('group', { name: '¿Declara renta?' }).getByRole('button', { name: 'Sí', exact: true }).click()
      await hoja.getByRole('button', { name: 'Guardar proveedor' }).click()
      await visible(p, 'Proveedor guardado: Distribuidora Andina.')
      await pasoCompra(p, 2)
      await elegir('Qué', 'Buscar ingrediente o empaque', 'Arequipe')
      await p.getByLabel('Cantidad', { exact: true }).last().fill('50')
      await p.getByLabel('Valor pagado (con IVA)').last().fill('1190000')
      await p.getByLabel('IVA de la factura (opcional)').fill('190000')
      await pasoCompra(p, 3)
      // La base es lo comprado sin IVA: 2,5 % de $ 1.000.000.
      const retencion = p.getByRole('group', { name: 'Retención' })
      await retencion.getByText(/Descuéntale \$\s?25\.000 de retención\. Págale \$\s?1\.165\.000\./).waitFor()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'Dinos si le descontaste la retención al proveedor.')
      await retencion.getByRole('button', { name: 'Sí, se la desconté' }).click()
      await visible(p, /Le pagas \$\s?1\.165\.000: el total menos la retención\./)
      await p.getByLabel('¿Con qué pagaste?').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transferencia' }).click()
      await p.screenshot({ path: `${CAPTURAS}/49-compra-con-retencion-escritorio.png`, fullPage: true })
      await p.getByRole('button', { name: 'Revisar' }).click()
      const resumen = p.getByRole('alertdialog')
      await resumen.getByText(/\$\s?25\.000 · se la descontaste/).waitFor()
      await resumen.getByText(/\$\s?1\.165\.000 · Transferencia/).waitFor()
      await resumen.getByRole('button', { name: 'Guardar compra' }).click()
      await visible(p, /Compra guardada y pagada/)
      await p.waitForURL(`${BASE}/compras/1`)
      const impuestos = p.getByLabel('Impuestos de la compra')
      await impuestos.getByText(/De eso es IVA \(queda en el costo\)/).waitFor()
      await impuestos.getByText('Para el proveedor').waitFor()
      await impuestos.getByText(/\$\s?1\.165\.000/).waitFor()
      await visible(p, 'Pagada por completo.')
    })
    await verificar('ui:com-04 la retención queda a nombre del proveedor y al proveedor solo se le debe lo demás', async () => {
      const enviado = escrituras.find((e) => e.tabla === 'registrar_compra').cuerpo.p_datos
      if (enviado.iva !== 190000 || enviado.retencion_descontada !== true || enviado.pago?.toda !== true) throw new Error(JSON.stringify(enviado))
      const c = db.compras[0]
      if (c.retenido !== 25000 || c.iva !== 190000 || c.iva_descontable || c.avisos.length !== 0) throw new Error(JSON.stringify(c))
      const proveedor = db.terceros.find((t) => t.nombre === 'Distribuidora Andina')
      const cuenta = db.cuentas_contables.find((k) => k.codigo === '236540').id
      if (!db.comprobante_lineas.some((l) => l.cuenta_id === cuenta && l.credito === 25000 && l.tercero_id === proveedor.id)) throw new Error('la retención no quedó con su tercero')
      // Con el IVA «por definir» todo lo pagado es costo; al proveedor se le pagó el total menos la retención.
      if (saldoDe('140505') !== 1190000 || saldoDe('236540') !== -25000 || saldoDe('220505') !== 0 || saldoDe('111005') !== -1165000) {
        throw new Error(`saldos ${saldoDe('140505')} ${saldoDe('236540')} ${saldoDe('220505')} ${saldoDe('111005')}`)
      }
    })
    await verificar('ui:com-04 con el régimen «por definir» la compra no propone retención', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Impuestos' }).click()
      await p.getByRole('group', { name: 'Régimen de la empresa' }).getByRole('button', { name: 'Por definir' }).click()
      await visible(p, 'Guardado.')
      await p.goto(`${BASE}/compras/nueva?base=1`)
      await p.getByRole('combobox', { name: 'Proveedor' }).filter({ hasText: 'Distribuidora Andina' }).waitFor()
      await pasoCompra(p, 2)
      await p.getByLabel('Valor pagado (con IVA)').fill('1190000')
      await revisarCompra(p)
      await p.getByRole('alertdialog').getByText(/\$\s?1\.190\.000 · Efectivo/).waitFor()
      if (await p.getByRole('group', { name: 'Retención' }).count()) throw new Error('propone retención con el régimen por definir')
    })

    // Fase 6: con esa compra (que retuvo $ 25.000) y una venta de feria, los impuestos de la venta y su informe.
    const centavos = (v) => Math.round(v * 100)
    await verificar('ui:imp-02 se confirma el IVA y se dice que el Envuelto lo lleva en ferias y no en pedidos', async () => {
      sembrarEvento(db)
      await p.goto(`${BASE}/contabilidad?vista=configuracion&apartado=impuestos&de=ventas`)
      await visible(p, 'Impuestos de lo que vendes')
      await p.getByRole('button', { name: /^Confirmar IVA/ }).click()
      await visible(p, 'Confirmado: IVA.')
      const fila = p.getByRole('region', { name: 'Productos y IVA', exact: true }).getByRole('listitem').filter({ hasText: 'Envuelto' })
      await fila.getByRole('button', { name: 'Es distinto en ferias' }).click()
      await fila.getByRole('group', { name: '¿Envuelto lleva IVA en ferias?' }).getByRole('button', { name: 'Sí', exact: true }).click()
      await esperar(() => db.producto_impuestos.length === 1)
      await fila.getByRole('group', { name: '¿Envuelto lleva IVA en pedidos?' }).getByRole('button', { name: 'No', exact: true }).click()
      await esperar(() => db.producto_impuestos.length === 2)
      const [feria, pedido] = db.producto_impuestos
      if (feria.canal !== 'feria' || !feria.aplica || feria.desde !== haceDias(0) || pedido.canal !== 'pedido' || pedido.aplica) throw new Error(JSON.stringify(db.producto_impuestos))
      await fila.getByText(/^Sí, desde el/).waitFor()
      await p.getByRole('listitem', { name: 'IVA', exact: true }).getByText('Lo llevan productos').waitFor()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/66-impuestos-de-venta-escritorio.png`, fullPage: true })
    })
    await verificar('ui:imp-02 la venta de feria cobra lo mismo y la contabilidad separa el IVA que va dentro del precio', async () => {
      await p.goto(`${BASE}/ferias/1`)
      for (let n = 0; n < 3; n++) await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      await p.getByRole('button', { name: /Cobrar \$\s?24\.000/ }).click()
      await p.getByText('Guardada', { exact: true }).first().waitFor({ timeout: 20000 })
      await esperar(() => db.evento_ventas.length === 1 && db.comprobantes.some((c) => c.tipo === 'VE'))
      const ve = db.comprobantes.find((c) => c.tipo === 'VE')
      const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === ve.id)
      const de = (codigo) => lineas.find((l) => l.cuenta_id === db.cuentas_contables.find((c) => c.codigo === codigo).id)
      if (lineas.length !== 3 || de('110505').debito !== 24000 || centavos(de('412001').credito) !== 2016807 || centavos(de('240805').credito) !== 383193) {
        throw new Error(JSON.stringify(lineas))
      }
      if (de('240805').detalle !== 'IVA 19 % de Envuelto') throw new Error(de('240805').detalle)
      if (db.cola_contable.some((i) => i.estado !== 'contabilizado')) throw new Error(JSON.stringify(db.cola_contable))
    })
    await verificar('ui:imp-02 ICA: solo un municipio lleva los ingresos y se marca qué cuentas entran a la base', async () => {
      await p.goto(`${BASE}/contabilidad?vista=configuracion&apartado=impuestos&de=ica`)
      await visible(p, 'ICA por municipio')
      await p.getByRole('button', { name: 'Confirmar Restrepo' }).click()
      await visible(p, 'Confirmado: Restrepo.')
      const medellin = p.getByRole('listitem', { name: 'Medellín (Antioquia)' })
      const base = medellin.getByRole('group', { name: 'Sobre qué se declara en Medellín' })
      await base.getByRole('button', { name: 'Sobre los ingresos' }).click()
      await p.locator('#ica-tarifa-2').fill('7')
      await p.getByRole('button', { name: 'Confirmar Medellín' }).click()
      await visible(p, /Los ingresos ya se declaran en otro municipio/)
      if (db.ica_municipios[1].base !== 'cero' || db.ica_municipios[1].confirmado) throw new Error(JSON.stringify(db.ica_municipios[1]))
      await base.getByRole('button', { name: 'Sin base (en cero)' }).click()
      await p.getByRole('group', { name: '¿Venta de helados envueltos entra a la base del ICA?' }).getByRole('button', { name: 'Suma', exact: true }).click()
      await esperar(() => db.cuentas_contables.find((c) => c.codigo === '412001').suma_ica === true)
      if (!db.ica_municipios[0].confirmado || db.comprobantes.some((c) => /ICA/.test(c.descripcion ?? ''))) throw new Error('el ICA no quedó confirmado o generó comprobantes')
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/68-ica-municipios-escritorio.png`, fullPage: true })
    })
    await verificar('ui:imp-02 Libros › Impuestos: retenciones, IVA e ICA del periodo salen de los libros', async () => {
      await p.goto(`${BASE}/contabilidad?vista=libros`)
      await p.getByRole('button', { name: 'Impuestos', exact: true }).click()
      const tarjeta = (titulo) => p.locator('[data-slot="card"]').filter({ has: p.getByText(titulo, { exact: true }) })
      const retenciones = tarjeta('Retenciones por pagar')
      const filaRetencion = retenciones.getByRole('row').filter({ hasText: 'Distribuidora Andina' })
      await filaRetencion.getByText(/^\$\s?1\.000\.000$/).waitFor()
      await filaRetencion.getByText(/^\$\s?25\.000$/).waitFor()
      await retenciones.getByText('Queda por pagar').waitFor()
      const iva = tarjeta('IVA y otros impuestos de las ventas')
      await iva.getByText(/^\$\s?3\.831,93$/).first().waitFor()
      await iva.getByText('IVA del periodo: a pagar').waitFor()
      const ica = tarjeta('ICA por municipio')
      const restrepo = ica.getByRole('row').filter({ hasText: 'Restrepo' })
      await restrepo.getByText(/^\$\s?20\.168,07$/).waitFor()
      await restrepo.getByText('4 por mil').waitFor()
      await restrepo.getByText(/^\$\s?80,67$/).waitFor()
      await ica.getByRole('row').filter({ hasText: 'Medellín' }).getByText('En cero').waitFor()
      if (centavos(saldoDe('236540')) !== -2500000 || centavos(saldoDe('240805')) !== -383193) throw new Error(`saldos ${saldoDe('236540')} ${saldoDe('240805')}`)
      const descarga = p.waitForEvent('download')
      await p.getByRole('button', { name: 'Descargar IVA' }).click()
      if (!/^iva-e-impuestos-de-venta-.*\.csv$/.test((await descarga).suggestedFilename())) throw new Error('no descargó el IVA')
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/69-informe-impuestos-escritorio.png`, fullPage: true })
    })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 6: el aviso de productos sin definir sus impuestos
  // =========================================================================
  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    const RUTA_VENTAS = `${BASE}/contabilidad?vista=configuracion&apartado=impuestos&de=ventas`
    const region = (impuesto) => p.getByRole('region', { name: `Productos y ${impuesto}`, exact: true })
    const pregunta = (impuesto, producto) => region(impuesto).getByRole('group', { name: `¿${producto} lleva ${impuesto}?` })
    await ingresar(p, 'contadora@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:imp-01 quien lleva la contabilidad ve cuántos productos están sin definir sus impuestos, y no los cambia', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await visible(p, 'Hay 2 productos sin definir sus impuestos')
      await visible(p, 'Mientras tanto sus ventas se contabilizan sin impuesto.')
      await visible(p, /Lo define la administración o quien lleva la contabilidad/)
      if (await p.getByRole('link', { name: 'Definir' }).count()) throw new Error('la contadora puede definir')
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/65-impuestos-pendientes-movil.png` })
      await p.goto(RUTA_VENTAS)
      await visible(p, 'Qué impuesto lleva cada producto')
      await region('IVA').getByText('Sin definir').first().waitFor()
      if (await p.getByRole('button', { name: /^Confirmar|^Todos|^Sí$|^No$/ }).count()) throw new Error('la contadora puede cambiar los impuestos')
    })
    await p.goto(`${BASE}/cuenta`)
    await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
    await p.waitForURL(/\/ingresar/)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:imp-01 la administración sigue el aviso; sin confirmar la tarifa no deja responder «Sí»', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await visible(p, 'Hay 2 productos sin definir sus impuestos')
      await p.getByRole('link', { name: 'Definir' }).click()
      await p.waitForURL(RUTA_VENTAS)
      await visible(p, 'Impuestos de lo que vendes')
      await noVisible(p, /sin definir sus impuestos/)
      await pregunta('IVA', 'Envuelto').getByRole('button', { name: 'Sí', exact: true }).click()
      await visible(p, 'Antes de responder «Sí», confirma la tarifa de IVA.')
      if (db.producto_impuestos.length) throw new Error('respondió «Sí» con la tarifa sin confirmar')
      await p.getByRole('button', { name: /^Confirmar IVA/ }).click()
      await visible(p, 'Confirmado: IVA.')
      if (!db.impuestos_venta[0].confirmado || db.impuestos_venta[1].confirmado) throw new Error(JSON.stringify(db.impuestos_venta))
    })
    await verificar('ui:imp-01 se responde una vez para pedidos y ferias, y el aviso baja hasta desaparecer', async () => {
      await pregunta('IVA', 'Envuelto').getByRole('button', { name: 'Sí', exact: true }).click()
      await esperar(() => db.producto_impuestos.length === 2)
      if (db.producto_impuestos.some((r) => r.producto_id !== 1 || r.impuesto_id !== 1 || !r.aplica || r.desde !== haceDias(0))
        || db.producto_impuestos.map((r) => r.canal).sort().join() !== 'feria,pedido') throw new Error(JSON.stringify(db.producto_impuestos))
      await region('IVA').getByText(/^Sí, desde el/).waitFor()
      await region('IVA').scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/67-impuesto-por-producto-movil.png` })
      // «No» se puede responder aunque la tarifa siga sin confirmar.
      await region('Impuesto a ultraprocesados').getByRole('button', { name: 'Todos no' }).click()
      await esperar(() => db.producto_impuestos.length === 6)
      await p.goto(`${BASE}/contabilidad`)
      await visible(p, 'Hay un producto sin definir sus impuestos')
      await p.getByRole('link', { name: 'Definir' }).click()
      await pregunta('IVA', 'Quesadillo').getByRole('button', { name: 'No', exact: true }).click()
      await esperar(() => db.producto_impuestos.length === 8)
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).waitFor()
      await p.waitForTimeout(800)
      await noVisible(p, /sin definir sus impuestos/)
      if (db.comprobantes.length) throw new Error('definir impuestos generó comprobantes')
    })
    await verificar('ui:imp-01 la ficha del producto dice qué impuestos lleva y que el precio ya los incluye', async () => {
      await p.goto(`${BASE}/productos/1`)
      const bloque = p.getByLabel('Impuestos de venta')
      await bloque.getByText(/Lleva IVA 19\s%.* · No lleva Impuesto a ultraprocesados 20\s%/).waitFor()
      await bloque.getByText(/El precio ya los incluye\./).waitFor()
      await bloque.getByRole('link', { name: 'Cambiar' }).waitFor()
      await bloque.scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/70-producto-impuestos-movil.png` })
    })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fases 4a y 4b: inventario valorizado por capas y costos
  // =========================================================================
  {
    const { contexto, p, db } = await nuevoContexto(navegador, escritorio)
    const PROVEEDOR = 'Lácteos del Valle'
    // La receta del Envuelto con cantidades: 10 unidades gastan 1 litro de leche y 10 hojas,
    // y la hechura vale $ 500 por helado cuando la hace otra persona.
    const insumo = (nombre) => db.insumos.find((i) => i.nombre === nombre)
    insumo('Leche').unidad_base = 'ml'
    insumo('Hojas').unidad_base = 'und'
    db.recetas.find((r) => r.id === 1).rendimiento_cantidad = 10
    const deLaReceta = { Leche: { cantidad: 1000, unidad: 'ml' }, Hojas: { cantidad: 10, unidad: 'und' }, 'Hechura de cucuruchos': { base_valor: 'por_helado' } }
    db.receta_lineas = db.receta_lineas.filter((l) => l.receta_id !== 1 || db.insumos.find((i) => i.id === l.insumo_id).nombre in deLaReceta)
    for (const l of db.receta_lineas.filter((x) => x.receta_id === 1)) Object.assign(l, deLaReceta[db.insumos.find((i) => i.id === l.insumo_id).nombre])

    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const capasDe = (nombre) => db.inventario_capas.filter((c) => c.insumo_id === insumo(nombre).id).sort((a, b) => a.id - b.id)
    const valorCapas = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.inventario_capas.filter((c) => c.cuenta_id === id).reduce((t, c) => t + c.costo_saldo, 0)
    }
    // Lo que vale el inventario por capas es lo que dicen los libros, cuenta por cuenta.
    const cuadra = () => {
      for (const codigo of ['140505', '145505', '143005']) {
        if (Math.abs(valorCapas(codigo) - saldoDe(codigo)) > 0.001) throw new Error(`${codigo}: capas ${valorCapas(codigo)} y libros ${saldoDe(codigo)}`)
      }
    }
    const elegir = async (etiqueta, buscar, texto, opcion = texto) => {
      await p.getByLabel(etiqueta, { exact: true }).last().click()
      await p.getByPlaceholder(buscar).fill(texto)
      await p.getByRole('option', { name: opcion }).click()
    }
    const comprar = async (items, fecha = null) => {
      await p.goto(`${BASE}/compras/nueva`)
      if (db.terceros.some((t) => t.nombre === PROVEEDOR)) {
        await elegir('Proveedor', 'Buscar proveedor', 'Lácteos', PROVEEDOR)
      } else {
        await elegir('Proveedor', 'Buscar proveedor', PROVEEDOR, `Crear «${PROVEEDOR}»`)
        await p.getByRole('dialog').getByLabel('Número', { exact: true }).fill('900123456')
        await p.getByRole('button', { name: 'Guardar proveedor' }).click()
        await visible(p, `Proveedor guardado: ${PROVEEDOR}.`)
      }
      if (fecha) await p.getByLabel('Fecha', { exact: true }).fill(fecha)
      await pasoCompra(p, 2)
      for (const [k, [nombre, cantidad, valor]] of items.entries()) {
        if (k) await p.getByRole('button', { name: 'Agregar ingrediente o empaque' }).click()
        await elegir('Qué', 'Buscar ingrediente o empaque', nombre, new RegExp(`^${nombre}(?! condensada)`))
        await p.getByLabel('Cantidad', { exact: true }).last().fill(String(cantidad))
        await p.getByLabel('Valor pagado (con IVA)').last().fill(String(valor))
      }
      const antes = db.compras.length
      await revisarCompra(p)
      await p.getByRole('alertdialog').getByRole('button', { name: /^Guardar/ }).click()
      await p.waitForURL(`${BASE}/compras/${antes + 1}`)
    }
    const producir = async (unidades, quien) => {
      await p.goto(`${BASE}/inventario`)
      await p.getByRole('button', { name: 'Registrar producción' }).first().click()
      await p.getByLabel('Producto').click()
      await p.getByRole('listbox').getByRole('option', { name: /Envuelto/ }).click()
      await p.getByLabel('Unidades producidas').fill(String(unidades))
      await p.getByRole('radio', { name: quien }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Registrar producción' }).click()
      await visible(p, new RegExp(`Producción registrada: \\+${unidades} Envuelto`))
    }
    const abrirInsumo = async (nombre) => {
      await p.goto(`${BASE}/productos?vista=insumos`)
      await p.getByRole('button', { name: new RegExp(`^${nombre}(?! condensada)`) }).click()
      const historial = p.getByRole('region', { name: 'Historial de costo' })
      await historial.waitFor()
      return historial
    }
    const libroInventario = async () => {
      await p.goto(`${BASE}/contabilidad?vista=libros&libro=inventario`)
      await visible(p, 'Vale el inventario')
    }

    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:inv-01 dos compras de leche a distinto precio y una producción: sale primero la más antigua', async () => {
      await comprar([['Leche', 1, 3000], ['Hojas', 20, 800]], haceDias(2))
      await comprar([['Leche', 1, 3600]])
      await producir(15, /Otra persona/)
      // 1.500 ml: los 1.000 de $ 3 y 500 de los de $ 3,60. 15 hojas de $ 40. Hechura: 15 × $ 500.
      const [vieja, nueva] = capasDe('Leche')
      if (vieja.saldo !== 0 || vieja.agotada_en !== haceDias(0) || nueva.saldo !== 500 || nueva.costo_saldo !== 1800) throw new Error(JSON.stringify([vieja, nueva]))
      const lote = db.inventario_capas.find((c) => c.origen === 'produccion')
      if (lote.costo_total !== 12900 || lote.estimado || lote.incompleto) throw new Error(JSON.stringify(lote))
      if (!db.comprobantes.some((c) => c.tipo === 'PR' && c.origen_tabla === 'producciones')) throw new Error('falta el comprobante de producción')
      if (saldoDe('140505') !== 1800 || saldoDe('145505') !== 200 || saldoDe('143005') !== 12900 || saldoDe('710505') !== 0 || saldoDe('740505') !== -7500) {
        throw new Error(`saldos ${saldoDe('140505')} ${saldoDe('145505')} ${saldoDe('143005')} ${saldoDe('710505')} ${saldoDe('740505')}`)
      }
      cuadra()
    })
    await verificar('ui:gen-01 el pago de los procesos por fuera abre con la categoría elegida en los ajustes', async () => {
      await p.getByRole('button', { name: 'Registrar pago' }).click()
      await p.waitForURL(/\/finanzas/)
      await p.getByLabel('Categoría', { exact: true }).getByText('Procesos delegados (cucuruchos, envoltura)').waitFor()
      if (!(await p.getByLabel('Concepto', { exact: true }).inputValue()).startsWith('Hechura y envoltura · producción #')) throw new Error('concepto sin prellenar')
      await p.keyboard.press('Escape')
    })
    await verificar('ui:inv-01 el insumo muestra su historial de costo: cuál se acabó y cuál está en uso', async () => {
      const historial = await abrirInsumo('Leche')
      await historial.getByText('Se gasta primero lo más antiguo.').waitFor()
      await historial.getByText(/^\$\s?3 por ml$/).waitFor()
      await historial.getByText(new RegExp(`Comprado el .* a ${PROVEEDOR} · se acabó el `)).waitFor()
      await historial.getByText(/^\$\s?3,60? por ml/).waitFor()
      await historial.getByText('En uso', { exact: true }).waitFor()
      await historial.getByText(/en uso · quedan 500 ml/).waitFor()
      await historial.scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/50-historial-costo-insumo-escritorio.png` })
    })
    await verificar('ui:inv-01 el historial también se ve al tocar el insumo en Inventario', async () => {
      await p.goto(`${BASE}/inventario`)
      await p.getByRole('button', { name: /^Leche(?! condensada)/ }).click()
      const historial = p.getByRole('dialog').getByRole('region', { name: 'Historial de costo' })
      await historial.getByText(/^\$\s?3,60? por ml/).waitFor()
      await historial.getByText(/en uso · quedan 500 ml/).waitFor()
    })
    await verificar('ui:inv-01 el producto muestra el costo real del último lote junto al de la receta', async () => {
      await p.goto(`${BASE}/productos/1`)
      await visible(p, 'Costo real del último lote')
      // $ 12.900 entre 15 unidades.
      await p.getByText(/^\$\s?860$/).first().waitFor()
      await visible(p, /Por unidad, con lo que de verdad costaron los insumos del lote/)
      await noVisible(p, 'Es estimado: se hizo con insumos que no tenían compra registrada.')
      const historial = p.getByRole('region', { name: 'Historial de costo' })
      await historial.getByText(/Producido el .* · en uso · está completa/).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/51-costo-real-producto-escritorio.png`, fullPage: true })
    })

    await verificar('ui:inv-02 al entregar un pedido sale el costo de lo vendido en su propio comprobante', async () => {
      await p.goto(`${BASE}/pedidos`)
      await p.getByRole('link', { name: 'Nuevo pedido' }).first().click()
      await p.getByLabel('Cliente', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Restaurante Pargo Rojo' }).click()
      await p.getByLabel('Unidades de Envuelto · Unidad').fill('10')
      await p.getByRole('button', { name: 'Revisar pedido' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Crear pedido' }).click()
      await p.waitForURL(/\/pedidos\/1$/)
      await p.getByRole('button', { name: 'Otro estado' }).click()
      await p.getByRole('menuitem', { name: 'Entregado' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Pedido #1: entregado.')
      // 10 unidades del lote de $ 860: el costo va aparte del ingreso de la venta.
      const costo = db.comprobantes.filter((c) => c.tipo === 'IN' && c.origen_tabla === 'movimientos_inventario')
      if (costo.length !== 1) throw new Error(`comprobantes de inventario: ${costo.length}`)
      if (saldoDe('612001') !== 8600 || saldoDe('143005') !== 4300) throw new Error(`saldos ${saldoDe('612001')} ${saldoDe('143005')}`)
      cuadra()
    })
    await verificar('ui:inv-02 Contabilidad › Libros › Inventario: lo que vale el inventario cuadra con los libros', async () => {
      await libroInventario()
      const tabla = p.getByRole('table').first()
      for (const [codigo, valor] of [['140505', '1.800'], ['145505', '200'], ['143005', '4.300']]) {
        const fila = tabla.getByRole('row', { name: new RegExp(codigo) })
        await fila.getByText('Cuadra', { exact: true }).waitFor()
        if ((await fila.getByText(new RegExp(`^\\$\\s?${valor.replace('.', '\\.')}$`)).count()) !== 2) throw new Error(`${codigo} no muestra ${valor} en capas y en libros`)
      }
      await noVisible(p, 'Por revisar')
      await noVisible(p, 'Se gastó más de lo que había entrado')
      // El kardex del producto: entra el lote y sale la venta, con su valor.
      await p.getByLabel('Insumo o producto').click()
      await p.getByRole('listbox').getByRole('option', { name: /Envuelto/ }).click()
      await visible(p, 'Historial de costo y movimientos de un ítem')
      await p.getByRole('region', { name: 'Historial de costo', exact: true }).getByText(/Producido el .* · en uso · quedan 5 und/).waitFor()
      const kardex = p.getByRole('table').last()
      await kardex.getByText(/\$\s?12\.900/).first().waitFor()
      await kardex.getByText(/\$\s?4\.300/).first().waitFor()
      await p.getByRole('button', { name: 'Descargar movimientos' }).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/52-libro-inventario-escritorio.png`, fullPage: true })
    })
    await verificar('ui:inv-02 Informes › Inventario muestra el inventario valorizado a una fecha', async () => {
      await p.goto(`${BASE}/informes?vista=inventario`)
      await visible(p, 'Valor del inventario')
      // Leche $ 1.800 + hojas $ 200 + 5 envueltos $ 4.300.
      await p.getByText(/^\$\s?6\.300$/).first().waitFor()
      await p.getByText(/^\$\s?2\.000$/).first().waitFor()
      await p.getByRole('button', { name: 'Descargar inventario' }).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/53-informe-inventario-valorizado-escritorio.png`, fullPage: true })
      // Antes de las compras no había nada.
      await p.getByLabel('Inventario al').fill(haceDias(3))
      await visible(p, 'No había inventario con costo en esa fecha.')
    })

    await verificar('ui:inv-03 producir con más de lo que hay no se bloquea: el faltante queda con costo estimado', async () => {
      // Quedan 500 ml de leche y 5 hojas; 10 envueltos piden 1.000 ml y 10 hojas.
      await producir(10, /La dueña/)
      const descubiertos = db.inventario_capas.filter((c) => c.origen === 'descubierto').map((c) => [db.insumos.find((i) => i.id === c.insumo_id).nombre, c.saldo, c.costo_saldo])
      if (JSON.stringify(descubiertos) !== JSON.stringify([['Leche', -500, -1800], ['Hojas', -5, -200]])) throw new Error(JSON.stringify(descubiertos))
      // El lote vale lo gastado: $ 1.800 + $ 1.800 estimados de leche y $ 200 + $ 200 estimados de hojas.
      const lote = db.inventario_capas.filter((c) => c.origen === 'produccion').at(-1)
      if (lote.costo_total !== 4000 || !lote.estimado) throw new Error(JSON.stringify(lote))
      cuadra()
      await libroInventario()
      const faltantes = p.getByRole('region', { name: 'Se gastó más de lo que había entrado' })
      await faltantes.getByText('Leche', { exact: true }).waitFor()
      await faltantes.getByText('Hojas', { exact: true }).waitFor()
      await faltantes.getByText(/^[-−]500 ml$/).waitFor()
      await noVisible(p, 'Por revisar')
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/54-inventario-estimado-escritorio.png`, fullPage: true })
      await p.goto(`${BASE}/productos/1`)
      await visible(p, 'Es estimado: se hizo con insumos que no tenían compra registrada.')
      await p.getByText(/≈\s?\$\s?400$/).first().waitFor()
    })
    await verificar('ui:inv-03 al llegar la compra se cubre el faltante y la diferencia de costo se ajusta sola', async () => {
      // La leche que faltaba se estimó a $ 3,60 y llegó a $ 4: 500 ml × $ 0,40 = $ 200 de ajuste.
      await comprar([['Leche', 1, 4000]])
      const [ajuste] = db.inventario_regularizaciones
      if (db.inventario_regularizaciones.length !== 1 || ajuste.cantidad !== 500 || ajuste.costo_estimado !== 1800 || ajuste.costo_real !== 2000) {
        throw new Error(JSON.stringify(db.inventario_regularizaciones))
      }
      if (!db.comprobantes.some((c) => c.tipo === 'IN' && c.origen_tabla === 'inventario_regularizaciones')) throw new Error('falta el comprobante del ajuste')
      if (saldoDe('612099') !== 200 || saldoDe('140505') !== 2000) throw new Error(`saldos ${saldoDe('612099')} ${saldoDe('140505')}`)
      cuadra()
      const historial = await abrirInsumo('Leche')
      await historial.getByText(/^\$\s?4 por ml/).waitFor()
      await historial.getByText(/en uso · quedan 500 ml/).waitFor()
      if (await historial.getByText('Sin costo real todavía').count()) throw new Error('la leche sigue en descubierto')
      await libroInventario()
      const faltantes = p.getByRole('region', { name: 'Se gastó más de lo que había entrado' })
      await faltantes.getByText('Hojas', { exact: true }).waitFor()
      if (await faltantes.getByText('Leche', { exact: true }).count()) throw new Error('la leche sigue en la lista de faltantes')
      await noVisible(p, 'Por revisar')
    })
    await verificar('ui:inv-03 el ajuste queda como comprobante con su nombre y nada por contabilizar', async () => {
      const pendientes = db.cola_contable.filter((i) => i.estado !== 'contabilizado')
      if (pendientes.length) throw new Error(JSON.stringify(pendientes))
      await p.goto(`${BASE}/contabilidad?vista=comprobantes`)
      await p.getByText(/Ajuste de costo de Leche/).first().click()
      await visible(p, /Inventario · ajuste de costo #1/)
      await visible(p, '612099 Ajustes de costo de inventario')
    })

    // -----------------------------------------------------------------------
    // Fase 4b: merma normal o por accidente, indirectos, costo de referencia y aviso de bajo costo
    // -----------------------------------------------------------------------
    const mermar = async (boton, cantidad, motivo, detalle = null) => {
      await p.goto(`${BASE}/inventario`)
      await p.getByRole('button', { name: boton }).click()
      await p.getByRole('dialog').getByRole('button', { name: 'Merma' }).click()
      await p.getByLabel('Cantidad perdida').fill(String(cantidad))
      await p.getByRole('radio', { name: motivo }).click()
      if (detalle) await p.getByLabel('Detalle').fill(detalle)
    }
    const guardarMerma = async () => {
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Merma guardada/)
    }
    const pregunta = () => p.getByRole('radiogroup', { name: '¿Fue algo normal o un accidente?' })

    await verificar('ui:inv-04 la merma pregunta si fue normal o un accidente, y sin respuesta no guarda', async () => {
      const antes = saldoDe('612095')
      await mermar(/^Leche(?! condensada)/, 100, 'Vencido')
      await pregunta().waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/55-merma-normal-o-accidente-escritorio.png` })
      await p.getByRole('button', { name: 'Revisar' }).click()
      await visible(p, 'Elige si fue normal o un accidente.')
      if (await p.getByRole('alertdialog').count()) throw new Error('dejó revisar sin responder')
      await pregunta().getByRole('radio', { name: /^Normal/ }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText('Fue algo normal.').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Merma guardada/)
      const m = db.movimientos_inventario.at(-1)
      if (m.clase_merma !== 'normal' || m.cantidad !== -100) throw new Error(JSON.stringify(m))
      // 100 ml de la leche de $ 4: va al costo, como siempre.
      if (saldoDe('612095') - antes !== 400) throw new Error(`612095 subió ${saldoDe('612095') - antes}`)
      cuadra()
    })
    await verificar('ui:inv-04 la merma por accidente va a un gasto aparte, no al costo', async () => {
      const antes = saldoDe('612095')
      await mermar(/^Leche(?! condensada)/, 50, 'Dañado o roto', 'Se cayó la jarra')
      await pregunta().getByRole('radio', { name: /^Accidente/ }).click()
      await p.getByRole('button', { name: 'Revisar' }).click()
      await p.getByRole('alertdialog').getByText('Fue un accidente.').waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Merma guardada/)
      const m = db.movimientos_inventario.at(-1)
      if (m.clase_merma !== 'accidente') throw new Error(JSON.stringify(m))
      if (saldoDe('539599') !== 200 || saldoDe('612095') !== antes) throw new Error(`saldos ${saldoDe('539599')} ${saldoDe('612095')}`)
      if (!db.comprobantes.some((c) => c.evento === 'merma_accidente' && c.origen_id === m.id)) throw new Error('falta el comprobante de la merma por accidente')
      cuadra()
      await p.goto(`${BASE}/inventario?vista=movimientos`)
      await visible(p, 'Dañado o roto: Se cayó la jarra · Accidente')
      await p.goto(`${BASE}/contabilidad?vista=comprobantes`)
      await p.getByText(/Dañado o roto: Se cayó la jarra · Leche/).first().click()
      await visible(p, '539599 Mermas por accidente')
    })
    await verificar('ui:inv-04 la degustación no pregunta: no es una pérdida por accidente', async () => {
      await mermar(/Envuelto · Unidad/, 1, 'Degustación')
      if (await pregunta().count()) throw new Error('pregunta por una degustación')
      await guardarMerma()
      const m = db.movimientos_inventario.at(-1)
      if (m.clase_merma !== 'normal' || m.motivo !== 'Degustación') throw new Error(JSON.stringify(m))
      cuadra()
    })

    const categoria = (nombre) => db.categorias_finanzas.find((c) => c.nombre === nombre)
    await verificar('ui:inv-05 un gasto se lleva al costo de lo producido solo con cuenta de producción y cifra', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'A qué cuenta va cada cosa' }).click()
      // Con cuenta de gasto no se deja.
      await p.getByRole('combobox', { name: 'Cómo se lleva Servicios' }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Costo de lo producido' }).click()
      await visible(p, 'Primero asígnale a «Servicios» una cuenta de costos de producción (las que empiezan por 7).')
      if (categoria('Servicios').tratamiento !== 'gasto') throw new Error('lo aceptó con cuenta de gasto')
      await p.getByRole('combobox', { name: 'Cuenta de Servicios' }).click()
      await p.getByRole('listbox').getByRole('option', { name: '730505 · Energía de planta' }).click()
      await esperar(() => categoria('Servicios').cuenta_id === db.cuentas_contables.find((c) => c.codigo === '730505').id)
      await p.getByRole('combobox', { name: 'Cómo se lleva Servicios' }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Costo de lo producido' }).click()
      await esperar(() => categoria('Servicios').tratamiento === 'costo_indirecto')
      await visible(p, 'Sin cifra: todavía no se reparte nada.')
      const cifra = p.getByLabel('Pesos por unidad producida de Servicios')
      await cifra.fill('150')
      await cifra.press('Tab')
      await esperar(() => categoria('Servicios').tasa_por_unidad === 150)
      await visible(p, 'Cada unidad que se produzca suma esta cifra a su costo. Los lotes ya producidos no cambian.')
      await p.waitForTimeout(300)
      await cifra.scrollIntoViewIfNeeded()
      await p.screenshot({ path: `${CAPTURAS}/56-costo-de-lo-producido-escritorio.png` })
    })
    await verificar('ui:inv-05 desde ahí cada lote absorbe la cifra por unidad, y los anteriores no cambian', async () => {
      const anteriores = db.inventario_capas.filter((c) => c.origen === 'produccion').map((c) => c.costo_total)
      await comprar([['Leche', 1, 4000], ['Hojas', 20, 800]])
      await producir(10, /La dueña/)
      // 1.000 ml de leche de $ 4, 10 hojas de $ 40 y $ 150 de servicios por cada uno de los 10.
      const lotes = db.inventario_capas.filter((c) => c.origen === 'produccion')
      const lote = lotes.at(-1)
      if (lote.costo_total !== 5900 || lote.estimado || lote.incompleto) throw new Error(JSON.stringify(lote))
      if (JSON.stringify(lotes.slice(0, -1).map((c) => c.costo_total)) !== JSON.stringify(anteriores)) throw new Error('cambió un lote anterior')
      const absorbido = db.produccion_indirectos.at(-1)
      if (db.produccion_indirectos.length !== 1 || absorbido.valor !== 1500 || absorbido.tasa !== 150) throw new Error(JSON.stringify(db.produccion_indirectos))
      // Lo repartido sale por el crédito de la cuenta de costos de producción.
      if (saldoDe('730505') !== -1500) throw new Error(`730505: ${saldoDe('730505')}`)
      cuadra()
      await p.goto(`${BASE}/productos/1`)
      await visible(p, 'Costo real del último lote')
      await p.getByText(/^\$\s?590$/).first().waitFor()
    })

    await verificar('ui:inv-06 el costo del insumo se actualiza solo con cada compra y la receta lo usa', async () => {
      const referencia = () => db.insumo_costos.find((k) => k.insumo_id === insumo('Leche').id)
      if (referencia()?.costo_unitario !== 4 || referencia().estado_dato !== 'confirmado') throw new Error(JSON.stringify(referencia()))
      await comprar([['Leche', 1, 5000]])
      if (referencia().costo_unitario !== 5) throw new Error(JSON.stringify(referencia()))
      await p.goto(`${BASE}/productos?vista=insumos`)
      await p.getByRole('button', { name: /^Leche(?! condensada)/ }).getByText(/^\$\s?5 \/ mililitro$/).waitFor()
      await p.getByRole('button', { name: /^Leche(?! condensada)/ }).click()
      await visible(p, /Es el de la última compra: \$\s?5\.000 por litro/)
      await visible(p, /Se actualiza solo con cada compra\./)
      const campo = p.getByLabel('Costo por mililitro')
      let costo = ''
      for (let k = 0; k < 30 && !/^5(,0+)?$/.test(costo); k++) {
        costo = await campo.inputValue()
        if (!/^5(,0+)?$/.test(costo)) await p.waitForTimeout(100)
      }
      if (!/^5(,0+)?$/.test(costo) || !(await campo.isDisabled())) throw new Error(`costo "${costo}"`)
      if (await p.getByRole('button', { name: 'Usar este costo' }).count()) throw new Error('sigue pidiendo decidir el costo')
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/57-costo-insumo-automatico-escritorio.png` })
      await p.keyboard.press('Escape')
      // La receta del Envuelto, ya con sus valores confirmados: 100 ml de leche a $ 5, una hoja de $ 40 y la hechura de $ 500.
      for (const l of db.receta_lineas.filter((x) => x.receta_id === 1 && x.cantidad != null)) l.base_valor = 'desde_insumo'
      await p.goto(`${BASE}/productos/1`)
      await p.getByText(/^(≈\s?)?\$\s?1\.040$/).first().waitFor()
    })
    await verificar('ui:inv-06 un insumo que nunca se ha comprado sí deja escribir su costo', async () => {
      await p.goto(`${BASE}/productos?vista=insumos`)
      await p.getByRole('button', { name: /^Cream Cheese/ }).click()
      const campo = p.getByLabel(/^Costo por /)
      if (await campo.isDisabled()) throw new Error('no deja escribir el costo de un insumo sin compras')
      await visible(p, 'Se actualiza solo con cada compra.')
      await p.keyboard.press('Escape')
    })

    await verificar('ui:inv-07 avisa de lo que se vende por debajo de lo que cuesta, sin tocar la contabilidad', async () => {
      await libroInventario()
      const aviso = p.getByRole('region', { name: 'Se venden por debajo de lo que cuestan' })
      await aviso.getByText('Ningún producto con costo conocido se vende por debajo de lo que cuesta.').waitFor()
      // Lo que se está vendiendo es del lote de $ 860. Si un cliente lo paga a $ 800, se pierden $ 60 por unidad.
      const comprobantes = db.comprobantes.length
      db.reglas_precio.find((x) => x.id === 2).precio_unitario = 800
      await libroInventario()
      await aviso.getByText(/Envuelto/).waitFor()
      await aviso.getByText(/^\$\s?860$/).waitFor()
      await aviso.getByText(/^\$\s?800/).waitFor()
      await aviso.getByText(/Restaurante Pargo Rojo · Pargo Rojo · cualquier cantidad/).waitFor()
      await aviso.getByText(/^\$\s?60$/).waitFor()
      await aviso.scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/58-se-vende-bajo-costo-escritorio.png` })
      await p.goto(`${BASE}/productos/1`)
      await visible(p, /Se vende por debajo de lo que cuesta: a \$\s?800 \(Restaurante Pargo Rojo\) se pierden \$\s?60 por unidad\./)
      if (db.comprobantes.length !== comprobantes) throw new Error('el aviso generó comprobantes')
      cuadra()
    })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 5: la factura del proveedor por XML (y fase 11: por correo)
  // =========================================================================
  {
    const { contexto, p, db, escrituras, control } = await nuevoContexto(navegador, movil)
    db.insumos.find((i) => i.nombre === 'Arequipe').unidad_base = 'g'
    db.insumos.find((i) => i.nombre === 'Leche').unidad_base = 'ml'
    const UID = '00000000-0000-0000-0000-0000000000d7'
    const existenciaDe = (nombre) => {
      const id = db.insumos.find((i) => i.nombre === nombre).id
      return db.movimientos_inventario.filter((m) => m.insumo_id === id).reduce((t, m) => t + m.cantidad, 0)
    }
    const cuadra = () => {
      const d = db.comprobante_lineas.reduce((t, l) => t + l.debito, 0)
      const c = db.comprobante_lineas.reduce((t, l) => t + l.credito, 0)
      if (Math.round(d * 100) !== Math.round(c * 100)) throw new Error(`débitos ${d} ≠ créditos ${c}`)
    }
    // Tres facturas inventadas del mismo proveedor: los mismos ítems, con otras cantidades.
    const renglones = (cajas, litros) => [
      { descripcion: 'AREQUIPE CAJA X 5 KG', codigo: 'AR-5K', cantidad: cajas, unidad: 'NIU', base: cajas * 50000, iva: cajas * 9500 },
      { descripcion: 'LECHE ENTERA BOLSA 1 L', codigo: 'LE-01', cantidad: litros, unidad: 'LTR', base: litros * 3000 },
      { descripcion: 'Servicio de transporte', cantidad: 1, unidad: '94', base: 12000 },
    ]
    const primera = xmlFactura({ cufe: cufeDePrueba(1), numero: 'FE-1042', fecha: haceDias(3), renglones: renglones(3, 24) })
    const segunda = xmlFactura({ cufe: cufeDePrueba(2), numero: 'FE-1050', fecha: haceDias(1), renglones: renglones(2, 12) })
    const tercera = xmlFactura({
      cufe: cufeDePrueba(3), numero: 'FE-1061', fecha: haceDias(1), renglones: renglones(1, 6),
      cliente: { numero: '222222222222', nombre: 'Consumidor final' },
    })
    const cargar = (archivo) => p.getByLabel('Archivo de la factura (XML o ZIP)').setInputFiles(archivo)
    const cargada = p.getByLabel('Factura cargada')
    const renglon = (k) => p.getByRole('listitem', { name: `Renglón ${k}`, exact: true })
    const porResponder = p.getByRole('status', { name: 'Renglones por responder' })

    await ingresar(p, 'compras@monet.test')
    await p.getByRole('heading', { name: /Camila/ }).waitFor({ timeout: 5000 })

    await verificar('ui:xml-01 «Cargar factura» pide primero el archivo y deja registrar a mano', async () => {
      await p.goto(`${BASE}/compras`)
      await p.getByRole('link', { name: 'Cargar factura' }).first().click()
      await p.waitForURL(`${BASE}/compras/nueva?factura=1`)
      await visible(p, 'Carga la factura del proveedor')
      await p.getByRole('button', { name: 'Cargar factura (XML o ZIP)' }).waitFor()
      await noVisible(p, '¿A quién le compraste?')
      await p.screenshot({ path: `${CAPTURAS}/59-cargar-factura-movil.png` })
      await p.getByRole('button', { name: 'No tengo el archivo: registrarla a mano' }).click()
      await visible(p, '¿A quién le compraste?')
      await visible(p, '¿Te mandaron la factura electrónica?')
    })
    await verificar('unit:ubl-02 en pantalla: una factura que no cuadra o el PDF por error no se cargan, y se dice por qué', async () => {
      await p.goto(`${BASE}/compras/nueva?factura=1`)
      await cargar(archivoXml('fe-mala.xml', xmlFactura({ cufe: cufeDePrueba(9), numero: 'FE-9', fecha: haceDias(1), renglones: renglones(1, 1), aPagar: 99000 })))
      await visible(p, 'Los valores de la factura no cuadran entre sí: regístrala a mano y adjunta la foto.')
      await cargar({ name: 'fe-1042.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 factura') })
      await visible(p, 'Ese es el PDF. Necesito el XML o el ZIP del mismo correo.')
      await noVisible(p, '¿A quién le compraste?')
      if (escrituras.some((e) => e.tabla === 'storage')) throw new Error('subió un archivo sin registrar nada')
    })
    await verificar('ui:xml-01 la factura llega llena: proveedor, fecha, número y valores, sin poder cambiarlos', async () => {
      await cargar(archivoXml('fe-1042.xml', primera))
      await cargada.getByText('Factura FE-1042').waitFor()
      await cargada.getByText(/Lácteos La Pradera S\.A\.S\. · NIT 900123456-7/).waitFor()
      await cargada.getByText(/^\$\s?262\.500$/).waitFor()
      await cargada.getByText(/^\$\s?28\.500$/).waitFor()
      await cargada.getByText(/Alimentos de Prueba S\.A\.S\. · 901234567/).waitFor()
      // El proveedor no existía: se crea con lo que trae la factura.
      const quien = p.getByLabel('Proveedor de la factura')
      await quien.getByText(/todavía no está entre\s+tus proveedores/).waitFor()
      await quien.getByRole('button', { name: 'Crear a Lácteos La Pradera S.A.S.' }).click()
      const hoja = p.getByRole('dialog')
      if ((await hoja.getByLabel('Número').inputValue()) !== '900123456') throw new Error('el documento no llegó escrito')
      if ((await hoja.getByLabel('Nombre').inputValue()) !== 'Lácteos La Pradera S.A.S.') throw new Error('el nombre no llegó escrito')
      await hoja.getByRole('button', { name: 'Guardar proveedor' }).click()
      await visible(p, 'Proveedor guardado: Lácteos La Pradera S.A.S..')
      await quien.getByText('Lácteos La Pradera S.A.S.', { exact: true }).waitFor()
      const enviado = escrituras.find((e) => e.tabla === 'crear_proveedor').cuerpo.p_datos
      if (enviado.tipo_documento !== 'NIT' || enviado.numero_documento !== '900123456' || enviado.tipo_persona !== 'juridica' || enviado.facturador_electronico !== true) {
        throw new Error(JSON.stringify(enviado))
      }
      for (const campo of ['#compra-fecha', '#compra-numero', '#compra-soporte']) {
        if (!(await p.locator(campo).isDisabled())) throw new Error(`se puede cambiar: ${campo}`)
      }
      if ((await p.locator('#compra-numero').inputValue()) !== 'FE-1042') throw new Error('número')
      if ((await p.locator('#compra-fecha').inputValue()) !== haceDias(3)) throw new Error('fecha')
      await pasoCompra(p, 2)
      await p.getByLabel('Total de la compra').getByText(/\$\s?262\.500/).waitFor()
      await visible(p, /De ese total, \$\s?28\.500 son IVA/)
      if (await p.getByLabel('IVA de la factura (opcional)').count()) throw new Error('deja escribir el IVA')
      if (await p.getByLabel('Valor pagado (con IVA)').filter({ visible: true }).count()) throw new Error('deja cambiar los valores')
    })
    await verificar('ui:xml-01 la primera vez se responde qué es cada renglón y cuánto trae', async () => {
      await porResponder.getByText('Faltan 3 renglones por responder.').waitFor()
      // Sin responder no deja seguir, y dice cuál falta.
      await p.getByRole('button', { name: 'Siguiente' }).click()
      await visible(p, 'Renglón 1 («AREQUIPE CAJA X 5 KG»): falta decir qué es.')
      // 1. Cajas de 5 kilos: la factura trae 3 cajas.
      await renglon(1).getByText(/En la factura: 3 · código AR-5K/).waitFor()
      await renglon(1).getByText(/^IVA \$\s?28\.500$/).waitFor()
      await renglon(1).getByRole('button', { name: 'Ingrediente o empaque' }).click()
      await renglon(1).getByLabel('¿Cuál?').click()
      await p.getByPlaceholder('Buscar ingrediente o empaque').fill('Arequipe')
      await p.getByRole('option', { name: 'Arequipe' }).click()
      await renglon(1).getByLabel('¿Cuánto trae cada uno?').fill('5')
      await renglon(1).getByText(/3 × 5 kg = entran 15 kg, a \$\s?11\.900 por kg\./).waitFor()
      await porResponder.getByText('Faltan 2 renglones por responder.').waitFor()
      // 2. La factura ya viene en litros: se propone sola.
      await renglon(2).getByRole('button', { name: 'Ingrediente o empaque' }).click()
      await renglon(2).getByLabel('¿Cuál?').click()
      await p.getByPlaceholder('Buscar ingrediente o empaque').fill('Leche')
      await p.getByRole('option', { name: 'Leche', exact: true }).click()
      await renglon(2).getByText(/Entran 24 l, a \$\s?3\.000 por litro\./).waitFor()
      await porResponder.getByText('Falta 1 renglón por responder.').waitFor()
      // 3. El transporte no es inventario: es un gasto.
      await renglon(3).getByRole('button', { name: 'Otro gasto' }).click()
      await renglon(3).getByLabel('¿En qué se gastó?').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transporte y domicilios' }).click()
      await porResponder.getByText('Todos los renglones están respondidos.').waitFor()
      await noVisible(p, /falta decir qué es/)
      await p.getByText('Proveedor guardado: Lácteos La Pradera S.A.S..').waitFor({ state: 'hidden', timeout: 8000 })
      await p.getByRole('button', { name: 'Siguiente' }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/60-factura-cargada-movil.png`, fullPage: true })
    })
    await verificar('ui:xml-01 se guarda con su archivo: entra al inventario y el IVA es el de la factura', async () => {
      await revisarCompra(p)
      const resumen = p.getByRole('alertdialog')
      await resumen.getByText('FE-1042 · electrónica, con su archivo').waitFor()
      await resumen.getByText('Arequipe, Leche, Transporte y domicilios').waitFor()
      await resumen.getByText(/\$\s?262\.500 · Efectivo/).waitFor()
      await resumen.getByText(/^\$\s?28\.500$/).waitFor()
      await resumen.getByRole('button', { name: 'Guardar compra y factura' }).click()
      await visible(p, /Compra guardada y pagada: \$\s?262\.500\./)
      await p.waitForURL(`${BASE}/compras/1`)
      await visible(p, /Factura electrónica FE-1042: su archivo quedó guardado con la compra\./)
      await p.getByRole('button', { name: 'Ver factura (XML)' }).waitFor()
      const c = db.compras[0]
      if (c.cufe !== cufeDePrueba(1) || c.xml_path !== `${UID}/${cufeDePrueba(1)}.xml` || c.iva !== 28500 || c.total !== 262500 || c.tipo_soporte !== 'factura_electronica') {
        throw new Error(JSON.stringify(c))
      }
      if (!db.facturas.includes(c.xml_path)) throw new Error('el archivo no quedó guardado')
      if (c.avisos.includes('factura_a_otro')) throw new Error('avisó «a nombre de otro» sin serlo')
      if (existenciaDe('Arequipe') !== 15000 || existenciaDe('Leche') !== 24000) throw new Error(`existencias ${existenciaDe('Arequipe')} / ${existenciaDe('Leche')}`)
      const ivas = db.compra_lineas.filter((l) => l.compra_id === 1).map((l) => l.iva).join()
      if (ivas !== '28500,0,0') throw new Error(`IVA por renglón ${ivas}`)
      const proveedor = db.terceros.find((t) => t.nombre === 'Lácteos La Pradera S.A.S.')
      if (proveedor.digito_verificacion !== 7 || proveedor.facturador_electronico !== true) throw new Error(JSON.stringify(proveedor))
      const sabido = db.proveedor_items.map((e) => `${e.clave}>${e.destino}:${e.contenido ?? ''}${e.unidad ?? ''}`).join(' | ')
      if (sabido !== 'c:ar-5k>insumo:5kg | c:le-01>insumo:1l | d:servicio de transporte>gasto:') throw new Error(sabido)
      // Primero sube el XML y después registra: una sola captura.
      const orden = escrituras.filter((e) => e.tabla === 'registrar_compra' || (e.tabla === 'storage' && e.cuerpo.bucket === 'facturas')).map((e) => e.tabla).join()
      if (orden !== 'storage,registrar_compra') throw new Error(orden)
      cuadra()
    })
    await p.getByText(/Compra guardada y pagada/).first().waitFor({ state: 'hidden', timeout: 8000 })
    await p.getByRole('button', { name: 'Ver factura (XML)' }).scrollIntoViewIfNeeded()
    await p.waitForTimeout(300)
    await p.screenshot({ path: `${CAPTURAS}/61-compra-con-factura-movil.png`, fullPage: true })

    await verificar('ui:xml-01 la segunda factura del mismo proveedor llega respondida: solo se revisa y se guarda', async () => {
      await p.goto(`${BASE}/compras/nueva?factura=1`)
      await cargar(archivoXml('fe-1050.xml', segunda))
      await cargada.getByText('Factura FE-1050').waitFor()
      // El proveedor se reconoce por su documento: no se pregunta nada.
      await p.getByLabel('Proveedor de la factura').getByText('Lácteos La Pradera S.A.S.', { exact: true }).waitFor()
      await pasoCompra(p, 2)
      await porResponder.getByText('Todos los renglones están respondidos.').waitFor()
      await renglon(1).getByText('Arequipe', { exact: true }).waitFor()
      await renglon(1).getByText(/2 × 5 kg = entran 10 kg, a \$\s?11\.900 por kg\./).waitFor()
      await renglon(2).getByText(/Entran 12 l, a \$\s?3\.000 por litro\./).waitFor()
      await renglon(3).getByText('Transporte y domicilios', { exact: true }).waitFor()
      for (const k of [1, 2, 3]) await p.getByRole('button', { name: `Cambiar renglón ${k}` }).waitFor()
      if (await p.getByRole('group', { name: /Qué es el renglón/ }).count()) throw new Error('vuelve a preguntar qué es')
      await p.getByRole('button', { name: 'Siguiente' }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/62-segunda-factura-ya-respondida-movil.png`, fullPage: true })
      await revisarCompra(p)
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar compra y factura' }).click()
      await visible(p, /Compra guardada y pagada: \$\s?167\.000\./)
      await p.waitForURL(`${BASE}/compras/2`)
      if (existenciaDe('Arequipe') !== 25000 || existenciaDe('Leche') !== 36000) throw new Error(`existencias ${existenciaDe('Arequipe')} / ${existenciaDe('Leche')}`)
      if (db.proveedor_items.length !== 3) throw new Error(`aprendió de más: ${db.proveedor_items.length}`)
      cuadra()
    })
    await verificar('db:xml-01 en pantalla: la misma factura no se registra dos veces', async () => {
      await p.goto(`${BASE}/compras/nueva?factura=1`)
      await cargar(archivoXml('fe-1042.xml', primera))
      await visible(p, /Esta factura ya está registrada: compra del .+ a Lácteos La Pradera S\.A\.S\., por \$\s?262\.500\./)
      if (!(await p.getByRole('button', { name: 'Siguiente' }).isDisabled())) throw new Error('deja seguir con una factura repetida')
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/63-factura-repetida-movil.png` })
      await p.getByRole('link', { name: 'Ver la compra' }).click()
      await p.waitForURL(`${BASE}/compras/1`)
      if (db.compras.length !== 2) throw new Error('registró la repetida')
    })
    await verificar('ui:xml-01 el ZIP del correo trae el PDF como soporte, y avisa si la factura salió a nombre de otro', async () => {
      await p.goto(`${BASE}/compras/nueva?factura=1`)
      await cargar(archivoZip('fe-1061.zip', tercera, Buffer.from('%PDF-1.4 factura')))
      await cargada.getByText('Factura FE-1061').waitFor()
      await cargada.getByText('El PDF que venía en el ZIP queda como soporte.').waitFor()
      await visible(p, 'fe-1061.pdf')
      await pasoCompra(p, 3)
      await visible(p, 'La factura no salió a nombre del negocio')
      await p.getByRole('button', { name: 'Revisar' }).click()
      const resumen = p.getByRole('alertdialog')
      await resumen.getByText(/La factura no salió a nombre del negocio/).waitFor()
      await resumen.getByRole('button', { name: 'Guardar compra y factura' }).click()
      await visible(p, /Compra guardada y pagada: \$\s?89\.500\./)
      await p.waitForURL(`${BASE}/compras/3`)
      await visible(p, /Salió a nombre de Consumidor final/)
      await p.getByRole('button', { name: 'Ver factura (XML)' }).waitFor()
      await p.getByRole('button', { name: 'Ver soporte' }).waitFor()
      const c = db.compras[2]
      if (!c.soporte_path?.startsWith(`${UID}/`) || !c.avisos.includes('factura_a_otro')) throw new Error(JSON.stringify(c))
    })
    await verificar('ui:xml-01 «Quitar la factura» deja lo cargado para corregirlo y registrarlo a mano', async () => {
      await p.goto(`${BASE}/compras/nueva?factura=1`)
      await cargar(archivoXml('fe-1070.xml', xmlFactura({ cufe: cufeDePrueba(4), numero: 'FE-1070', fecha: haceDias(1), renglones: renglones(1, 2) })))
      await cargada.getByText('Factura FE-1070').waitFor()
      await porResponder.getByText('Todos los renglones están respondidos.').waitFor()
      await cargada.getByRole('button', { name: 'Quitar la factura' }).click()
      await p.waitForURL(`${BASE}/compras/nueva`)
      await visible(p, '¿Te mandaron la factura electrónica?')
      await p.getByRole('combobox', { name: 'Proveedor' }).filter({ hasText: 'Lácteos La Pradera S.A.S.' }).waitFor()
      const numero = p.getByLabel('Número (opcional)')
      if ((await numero.inputValue()) !== 'FE-1070' || (await numero.isDisabled())) throw new Error('el número no quedó editable')
      const valores = p.getByLabel('Valor pagado (con IVA)')
      if ((await valores.count()) !== 3) throw new Error(`líneas ${await valores.count()}`)
      if (!/^59\.500$/.test(await valores.first().inputValue())) throw new Error(`valor ${await valores.first().inputValue()}`)
      if (!/^9\.500$/.test(await p.getByLabel('IVA de la factura (opcional)').inputValue())) throw new Error('IVA')
      await pasoCompra(p, 2)
      await p.getByRole('combobox', { name: 'Qué' }).filter({ hasText: 'Arequipe' }).waitFor()
      // Ya es una compra a mano: se guarda sin archivo.
      await valores.first().fill('60000')
      await revisarCompra(p)
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar compra', exact: true }).click()
      await p.waitForURL(`${BASE}/compras/4`)
      if (db.compras[3].cufe != null || db.compras[3].total !== 78000 || db.facturas.length !== 3) throw new Error(JSON.stringify(db.compras[3]))
    })

    // Fase 11: las facturas llegan por correo. Lo que deja la función «recibir-factura».
    const cufeCorreo = cufeDePrueba(5)
    control.correo.set(`facturas/correo/${cufeCorreo}.xml`, Buffer.from(xmlFactura({ cufe: cufeCorreo, numero: 'FE-1080', fecha: haceDias(1), renglones: renglones(1, 6) }), 'utf8'))
    control.correo.set(`comprobantes/correo/${cufeCorreo}.pdf`, Buffer.from('%PDF-1.4 factura por correo'))
    const llego = (min) => new Date(Date.now() - min * 60000).toISOString()
    const recibida = (fila) => ({
      correo_id: `correo-${fila.id}`, adjunto: '', remitente: 'Lácteos La Pradera <facturas@pradera.test>', asunto: null, fragmento: null, motivo: null, detalle: null,
      cufe: null, numero: null, fecha: null, emisor_documento: null, emisor_nombre: null, adquirente_documento: null, adquirente_nombre: null, total: null,
      xml_path: null, pdf_path: null, compra_id: null, tercero_id: null, descartada_en: null, ...fila,
    })
    db.facturas_recibidas.push(
      recibida({ id: 1, adjunto: 'adj-1', recibido_en: llego(5), asunto: 'Factura FE-1080', estado: 'por_confirmar', cufe: cufeCorreo, numero: 'FE-1080', fecha: haceDias(1),
        emisor_documento: '900123456', emisor_nombre: 'Lácteos La Pradera S.A.S.', adquirente_documento: '901234567', adquirente_nombre: 'Alimentos de Prueba S.A.S.',
        total: 89500, xml_path: `correo/${cufeCorreo}.xml`, pdf_path: `correo/${cufeCorreo}.pdf` }),
      recibida({ id: 2, adjunto: 'adj-2', recibido_en: llego(30), asunto: 'Factura FE-1042', estado: 'rechazada', motivo: 'ya_registrada', cufe: cufeDePrueba(1),
        numero: 'FE-1042', fecha: haceDias(3), emisor_nombre: 'Lácteos La Pradera S.A.S.', total: 262500, xml_path: `correo/${cufeDePrueba(1)}.xml`, compra_id: 1 }),
      recibida({ id: 3, recibido_en: llego(60), remitente: 'Equipo de Gmail <forwarding-noreply@google.test>', asunto: 'Confirmación de reenvío de Gmail',
        estado: 'otro_correo', fragmento: 'Recibimos una solicitud para reenviar tu correo.\nCódigo de confirmación: 123456789' }),
    )
    await verificar('ui:xml-02 la factura que llegó por correo aparece en Inicio y en Compras, por confirmar', async () => {
      await p.goto(`${BASE}/`)
      const tarjeta = p.getByText('1 factura por confirmar')
      await tarjeta.waitFor()
      await p.locator('[data-lista="facturas-por-confirmar"]').getByText(/Lácteos La Pradera S\.A\.S\..*\$\s?89\.500/).waitFor()
      await p.getByRole('link', { name: 'Revisarlas' }).click()
      await p.waitForURL(`${BASE}/compras?ver=por_confirmar`)
      await p.getByRole('button', { name: 'Por confirmar (1)', pressed: true }).waitFor()
      const lista = p.getByRole('list', { name: 'Facturas recibidas' })
      await lista.getByText('Lácteos La Pradera S.A.S.').waitFor()
      await lista.getByText(/Factura FE-1080/).waitFor()
      await lista.getByText(/^\$\s?89\.500$/).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/64b-facturas-por-correo-movil.png` })
    })
    await verificar('ui:xml-02 «Revisar» abre la compra llena, como al cargar el archivo, y al guardarla sale de la bandeja', async () => {
      await p.getByRole('link', { name: 'Revisar' }).click()
      await p.waitForURL(`${BASE}/compras/nueva?recibida=1`)
      await cargada.getByText('Factura FE-1080').waitFor()
      await p.getByLabel('Proveedor de la factura').getByText('Lácteos La Pradera S.A.S.', { exact: true }).waitFor()
      await pasoCompra(p, 2)
      await porResponder.getByText('Todos los renglones están respondidos.').waitFor()
      await cargada.getByText('El PDF que venía en el ZIP queda como soporte.').waitFor()
      await revisarCompra(p)
      await p.getByRole('alertdialog').getByRole('button', { name: 'Guardar compra y factura' }).click()
      await visible(p, /Compra guardada y pagada: \$\s?89\.500\./)
      await p.waitForURL(`${BASE}/compras/5`)
      const c = db.compras[4]
      if (c.cufe !== cufeCorreo || c.xml_path !== `${UID}/${cufeCorreo}.xml` || !c.soporte_path?.startsWith(`${UID}/`)) throw new Error(JSON.stringify(c))
      const r = db.facturas_recibidas[0]
      if (r.estado !== 'registrada' || r.compra_id !== 5) throw new Error(JSON.stringify(r))
      await p.goto(`${BASE}/compras?ver=por_confirmar`)
      await visible(p, 'No hay facturas por confirmar')
      await p.getByRole('button', { name: 'Por confirmar (0)' }).waitFor()
      cuadra()
    })
    await verificar('ui:xml-02 una rechazada dice por qué y lleva a la compra; un correo sin factura muestra su código y se descarta', async () => {
      await p.getByRole('button', { name: 'Rechazadas' }).click()
      const rechazadas = p.getByRole('list', { name: 'Facturas recibidas' })
      await rechazadas.getByText('Esta factura ya está registrada como compra.').waitFor()
      if (await rechazadas.getByRole('link', { name: /Revisar/ }).count()) throw new Error('deja revisar una factura ya registrada')
      await p.getByRole('button', { name: 'Otros correos' }).click()
      const otros = p.getByRole('list', { name: 'Otros correos' })
      await otros.getByText('Confirmación de reenvío de Gmail').waitFor()
      await otros.getByText(/Código de confirmación: 123456789/).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/64c-otros-correos-movil.png` })
      await otros.getByRole('button', { name: 'Descartar' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByRole('button', { name: 'Descartar' }).click()
      await dialogo.getByText('Escribe por qué la sacas.').waitFor()
      await dialogo.getByLabel('¿Por qué la sacas de la bandeja?').fill('Ya confirmé el reenvío')
      await dialogo.getByRole('button', { name: 'Descartar' }).click()
      await visible(p, 'Ningún otro correo')
      const r = db.facturas_recibidas[2]
      if (r.estado !== 'descartada' || r.motivo_descarte !== 'Ya confirmé el reenvío') throw new Error(JSON.stringify(r))
      await p.getByRole('button', { name: 'Rechazadas' }).click()
      await p.getByRole('list', { name: 'Facturas recibidas' }).getByRole('link', { name: 'Ver la compra' }).click()
      await p.waitForURL(`${BASE}/compras/1`)
    })

    // La contadora llega del comprobante a la factura.
    await p.goto(`${BASE}/cuenta`)
    await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
    await p.waitForURL(/\/ingresar/)
    await ingresar(p, 'contadora@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('db:xml-02 en pantalla: el comprobante de la compra lleva a la factura (XML) y a su soporte', async () => {
      await p.goto(`${BASE}/contabilidad?vista=comprobantes`)
      await p.getByRole('button', { name: /CO-3/ }).first().click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Comprobante CO-3').waitFor()
      const soportes = hoja.getByRole('group', { name: 'Soportes del comprobante' })
      await soportes.getByRole('button', { name: 'Ver factura (XML)' }).waitFor()
      await soportes.getByRole('button', { name: 'Ver soporte' }).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/64-comprobante-con-factura-movil.png` })
      await p.keyboard.press('Escape')
      // Una compra a mano y sin foto no muestra soportes.
      await p.getByRole('button', { name: /CO-4/ }).first().click()
      await hoja.getByText('Comprobante CO-4').waitFor()
      await hoja.getByText('Sumas iguales').waitFor()
      if (await hoja.getByRole('group', { name: 'Soportes del comprobante' }).count()) throw new Error('muestra soportes que no hay')
      await p.keyboard.press('Escape')
      cuadra()
    })
    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 12: seguimiento diario, conteo completo y lista de arranque
  // =========================================================================
  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:seg-01 el tablero muestra cada día y la administración lo marca revisado', async () => {
      await p.goto(`${BASE}/contabilidad?vista=seguimiento`)
      await p.getByText('Lo pendiente').waitFor()
      const dias = p.getByRole('list', { name: 'Días' })
      await dias.waitFor()
      await p.getByRole('button', { name: /^Por revisar \(\d+\)$/, pressed: true }).waitFor()
      await dias.getByRole('button', { name: 'Marcar' }).first().click()
      const hoja = p.getByRole('dialog')
      await hoja.getByRole('radio', { name: /Revisado/ }).click()
      await hoja.getByLabel('Nota (opcional)').fill('Todo cuadra')
      await hoja.getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Día marcado: revisado.')
      const m = db.seguimiento_dias.find((x) => x.fecha === haceDias(0))
      if (!m || m.estado !== 'revisado' || m.nota !== 'Todo cuadra') throw new Error(JSON.stringify(db.seguimiento_dias))
      await p.getByRole('button', { name: 'Todos' }).click()
      await dias.getByText(/Revisado por .*«Todo cuadra»/).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/65-seguimiento-movil.png` })
    })
    await verificar('ui:seg-01 «Contar todo» guarda solo las diferencias como ajustes', async () => {
      const existe = (campo, id) => db.movimientos_inventario.filter((m) => m[campo] === id).reduce((s, m) => s + m.cantidad, 0)
      const pr = db.presentaciones.find((x) => x.activo !== false && Number.isInteger(existe('presentacion_id', x.id)) && existe('presentacion_id', x.id) >= 0)
      const producto = db.productos.find((x) => x.id === pr.producto_id)
      const insumo = db.insumos.find((i) => i.activo !== false && i.tipo !== 'proceso' && Number.isInteger(existe('insumo_id', i.id)) && existe('insumo_id', i.id) >= 0)
      const antes = db.movimientos_inventario.length
      await p.goto(`${BASE}/inventario`)
      await p.getByRole('button', { name: 'Otro movimiento' }).click()
      await p.getByRole('menuitem', { name: 'Contar todo' }).click()
      await p.waitForURL(`${BASE}/inventario?contar=todo`)
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel(`Contado de ${producto.nombre} ${pr.nombre}`, { exact: true }).fill(String(existe('presentacion_id', pr.id) + 2))
      await hoja.getByLabel(`Contado de ${insumo.nombre} ${insumo.tipo}`, { exact: true }).fill(String(existe('insumo_id', insumo.id)))
      await hoja.getByText(/Contaste 2 de \d+\. 1 con diferencia\./).waitFor()
      await hoja.getByRole('button', { name: 'Revisar' }).click()
      const confirmar = p.getByRole('alertdialog')
      await confirmar.getByRole('list', { name: 'Diferencias del conteo' }).getByText(producto.nombre).waitFor()
      await confirmar.getByText('1 producto coincide.').waitFor()
      await confirmar.getByRole('button', { name: 'Guardar el conteo' }).click()
      await visible(p, 'Conteo guardado: 1 ajuste.')
      const nuevos = db.movimientos_inventario.slice(antes)
      if (db.tomas_fisicas.length !== 1 || nuevos.length !== 1 || nuevos[0].cantidad !== 2 || nuevos[0].toma_id !== db.tomas_fisicas[0].id
        || nuevos[0].presentacion_id !== pr.id || nuevos[0].motivo !== 'Conteo físico completo') throw new Error(JSON.stringify({ tomas: db.tomas_fisicas, nuevos }))
      await p.waitForURL(`${BASE}/inventario`)
    })
    await verificar('ui:seg-01 la lista de arranque se marca y la oficial avisa lo que falta antes de iniciar', async () => {
      await p.goto(`${BASE}/contabilidad?vista=configuracion`)
      const lista = p.getByRole('region', { name: 'Lista de arranque' })
      await lista.getByText(/Antes de iniciar la oficial: \d+ de 14 listos/).waitFor()
      await lista.getByText('Conteo de todo el inventario').waitFor()
      await lista.getByRole('checkbox', { name: 'Usuarios revisados' }).click()
      await p.waitForFunction(() => true)
      for (let i = 0; i < 20 && !db.arranque_marcas.some((m) => m.clave === 'usuarios'); i++) await p.waitForTimeout(100)
      if (!db.arranque_marcas.some((m) => m.clave === 'usuarios')) throw new Error('no marcó usuarios')
      await lista.getByRole('checkbox', { name: 'Usuarios revisados', checked: true }).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/66-lista-arranque-movil.png` })
      await p.getByRole('button', { name: 'Iniciar la contabilidad oficial' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText(/Faltan \d+ puntos de la lista de arranque\./).waitFor()
      const iniciar = dialogo.getByRole('button', { name: 'Sí, iniciar la oficial' })
      if (await iniciar.isEnabled()) throw new Error('deja iniciar sin marcar que entiende lo que falta')
      await dialogo.getByRole('checkbox').click()
      await p.waitForFunction(() => true)
      if (!(await iniciar.isEnabled())) throw new Error('no deja iniciar tras marcar que entiende')
      await dialogo.getByRole('button', { name: 'Cancelar' }).click()
      if (db.ajustes_contables[0].estado !== 'practica') throw new Error('inició la oficial')
    })
    await verificar('ui:seg-01 Inicio muestra a la administración cómo quedó ayer', async () => {
      await p.goto(`${BASE}/`)
      await p.getByText('Seguimiento del día').waitFor()
      await p.getByText(/^Ayer: /).waitFor()
      await p.locator('[data-tarjeta="seguimiento"]').waitFor()
    })
    await verificar('ui:ap-01 la apertura reparte entre los socios y queda como AP en la fecha de inicio', async () => {
      const base = db.terceros[0]
      const sig = () => Math.max(...db.terceros.map((t) => t.id)) + 1
      db.terceros.push({ ...base, id: sig(), cliente_id: null, nombre: 'Socia Uno', es_cliente: false, es_socio: true })
      db.terceros.push({ ...base, id: sig(), cliente_id: null, nombre: 'Socio Dos', es_cliente: false, es_socio: true })
      db.activos_fijos.push({ id: 900, descripcion: 'Nevera vieja', fecha_compra: haceDias(400), costo: 1000000, depreciacion_inicial: 200000,
        estado: 'activo', cuenta_id: null, compra_linea_id: null, vida_util_meses: null, uso: null, valor_residual: 0, inicio_depreciacion: null })
      await p.goto(`${BASE}/contabilidad?vista=configuracion`)
      const region = p.getByRole('region', { name: 'Apertura' })
      await region.getByText('Sin preparar').waitFor()
      await region.getByRole('button', { name: 'Preparar la apertura' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Caja menor (efectivo)').fill('300000')
      await hoja.getByRole('region', { name: 'Equipos de la apertura' }).getByText('Nevera vieja').waitFor()
      await hoja.getByRole('button', { name: 'Repartir en partes iguales' }).click()
      const resumen = hoja.getByRole('region', { name: 'Resumen de la apertura' })
      await resumen.getByText(/La empresa arranca con/).waitFor()
      await resumen.getByText(/^Socia Uno aporta .*\(50 %\)$/).waitFor()
      await p.waitForTimeout(300)
      await p.screenshot({ path: `${CAPTURAS}/67-apertura-movil.png` })
      await hoja.getByRole('button', { name: 'Registrar la apertura' }).click()
      await visible(p, /^Apertura registrada como AP-\d+\.$/)
      const ap = db.comprobantes.find((k) => k.origen_tabla === 'aperturas')
      const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === ap?.id)
      const cuenta = (codigo) => db.cuentas_contables.find((c) => c.codigo === codigo).id
      const suma = (codigo, lado) => lineas.filter((l) => l.cuenta_id === cuenta(codigo)).reduce((t, l) => t + (l[lado] ?? 0), 0)
      const socios = lineas.filter((l) => l.cuenta_id === cuenta('310505'))
      const debitos = lineas.reduce((t, l) => t + (l.debito ?? 0), 0)
      if (!ap || ap.tipo !== 'AP' || suma('110505', 'debito') !== 300000 || suma('152005', 'debito') !== 1000000 || suma('159205', 'credito') !== 200000
        || socios.length !== 2 || Math.abs(socios.reduce((t, l) => t + l.credito, 0) - (debitos - 200000)) > 0.01) {
        throw new Error(JSON.stringify({ ap, lineas }))
      }
      await region.getByText(/^Registrada como AP-\d+ el /).waitFor()
      const lista = p.getByRole('region', { name: 'Lista de arranque' })
      await lista.getByRole('listitem').filter({ hasText: 'Apertura preparada' }).getByLabel('Listo').waitFor()
    })

    await contexto.close()
  }

  // =========================================================================
  // Contabilidad, fase 7: equipos, cierre de mes y estados financieros
  // =========================================================================
  {
    const contexto = await navegador.newContext({ ...escritorio, acceptDownloads: true })
    const { db } = await simularSupabase(contexto)
    const p = await contexto.newPage()
    const hoy = haceDias(0)
    const mesActual = `${hoy.slice(0, 7)}-01`
    const anio = Number(hoy.slice(0, 4))
    sembrarLibros(db, mesActual)
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const fila = (nombre) => p.getByRole('row', { name: nombre })
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:ef-01 un equipo que ya se tenía se agrega sin comprobante y queda con la vida útil por definir', async () => {
      await p.goto(`${BASE}/contabilidad?vista=equipos`)
      await visible(p, 'Todavía no hay equipos')
      await p.getByRole('button', { name: 'Agregar un equipo que ya tenías' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByRole('button', { name: 'Guardar' }).click()
      await hoja.getByText('Escribe qué equipo es.').waitFor()
      await hoja.getByLabel('Qué equipo es').fill('Congelador horizontal')
      await hoja.getByLabel('Cuándo se compró').fill(mesActual)
      await hoja.getByLabel('Cuánto costó').fill('2400000')
      await hoja.getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Equipo guardado.')
      const lista = p.getByRole('list', { name: 'Equipos' })
      await lista.getByText('Vida útil por definir').waitFor()
      await lista.getByText('Ya se tenía').waitFor()
      // La pestaña avisa cuántos equipos faltan por definir.
      await p.getByRole('tab', { name: /^Equipos\s*1$/ }).waitFor()
      if (db.activos_fijos.length !== 1 || db.activos_fijos[0].vida_util_meses !== null || db.comprobantes.length !== 6) throw new Error(JSON.stringify(db.activos_fijos))
    })
    await verificar('ui:ef-01 sin vida útil el cierre avisa, no deprecia y deja cerrar', async () => {
      await p.getByRole('tab', { name: 'Cierre' }).click()
      // Solo el mes con movimientos se puede cerrar.
      await p.getByRole('button', { name: 'Revisar y cerrar' }).first().waitFor()
      if ((await p.getByRole('button', { name: 'Revisar y cerrar' }).count()) !== 1) throw new Error('ofrece cerrar meses sin movimientos')
      await p.getByRole('button', { name: 'Revisar y cerrar' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('1 equipo sin vida útil').waitFor()
      await hoja.getByText(/Congelador horizontal\. No se les registra desgaste este mes; el mes se puede cerrar igual\./).waitFor()
      await hoja.getByText('Este mes todavía no termina.', { exact: false }).waitFor()
      if (await hoja.getByText('Desgaste de los equipos este mes').count()) throw new Error('propone depreciar un equipo sin vida útil')
      if (!(await hoja.getByRole('button', { name: 'Cerrar el mes' }).isEnabled())) throw new Error('no deja cerrar')
      await hoja.getByRole('button', { name: 'Cancelar' }).click()
    })
    await verificar('ui:ef-01 se define la vida útil y el uso del equipo', async () => {
      await p.getByRole('tab', { name: /^Equipos\s*1$/ }).click()
      await p.getByRole('button', { name: 'Definir Congelador horizontal' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Vida útil').fill('60')
      await hoja.getByRole('button', { name: 'Guardar' }).click()
      await hoja.getByText('Escribe la vida útil y para qué se usa, o deja las dos sin llenar.').waitFor()
      await hoja.getByRole('group', { name: 'Para qué se usa' }).getByRole('button', { name: 'Producción' }).click()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/71-equipo-vida-util-escritorio.png` })
      await hoja.getByRole('button', { name: 'Guardar' }).click()
      await visible(p, 'Equipo guardado.')
      const lista = p.getByRole('list', { name: 'Equipos' })
      await lista.getByText(/60 meses \(5 años\) · Producción · Desgastado \$\s?0 · Falta \$\s?2\.400\.000/).waitFor()
      await p.getByRole('tab', { name: 'Equipos', exact: true }).waitFor()
      const e = db.activos_fijos[0]
      if (e.vida_util_meses !== 60 || e.uso !== 'planta') throw new Error(JSON.stringify(e))
    })
    await verificar('ui:ef-01 revisar y cerrar el mes: muestra el desgaste, lo registra y el mes queda cerrado', async () => {
      await p.getByRole('tab', { name: 'Cierre' }).click()
      await p.getByRole('button', { name: 'Revisar y cerrar' }).click()
      const hoja = p.getByRole('dialog')
      const desgaste = hoja.getByRole('region', { name: 'Desgaste de los equipos' })
      await desgaste.getByText('Congelador horizontal').waitFor()
      await desgaste.getByText(/\$\s?40\.000/).first().waitFor()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/72-cierre-revisar-mes-escritorio.png` })
      await hoja.getByRole('button', { name: 'Cerrar el mes' }).click()
      await visible(p, 'Mes cerrado.')
      await p.getByRole('button', { name: 'Reabrir', exact: true }).waitFor()
      const dp = db.comprobantes.find((c) => c.tipo === 'DP')
      if (!dp || dp.fecha.slice(0, 7) !== hoy.slice(0, 7) || dp.origen_tabla !== 'depreciaciones_mes') throw new Error(JSON.stringify(dp))
      if (saldoDe('730510') !== 40000 || saldoDe('159205') !== -40000) throw new Error(`saldos ${saldoDe('730510')} ${saldoDe('159205')}`)
      if (db.periodos_contables[0].estado !== 'cerrado' || db.depreciaciones_mes[0].total !== 40000) throw new Error(JSON.stringify(db.depreciaciones_mes))
      await capturaLimpia(p, { path: `${CAPTURAS}/73-cierre-escritorio.png`, fullPage: true })
    })
    await verificar('ui:ef-01 el comprobante de depreciación dice de dónde sale y cómo se deshace', async () => {
      await p.getByRole('tab', { name: 'Comprobantes' }).click()
      await p.getByRole('button', { name: /DP-1/ }).first().click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Cierre del mes · depreciación de equipos').waitFor()
      await hoja.getByText('Para deshacerlo, reabre ese mes en Cierre.', { exact: false }).waitFor()
      if (await hoja.getByRole('button', { name: /Reversar/ }).count()) throw new Error('deja reversar a mano la depreciación')
      await p.keyboard.press('Escape')
      await p.getByRole('tab', { name: 'Equipos', exact: true }).click()
      await p.getByRole('list', { name: 'Equipos' }).getByText(/Desgastado \$\s?40\.000 · Falta \$\s?2\.360\.000/).waitFor()
    })
    await verificar('ui:ef-01 Estados: la situación financiera cuadra y el primer año no inventa cifras anteriores', async () => {
      await p.getByRole('tab', { name: 'Estados' }).click()
      await p.getByRole('heading', { name: 'Estado de situación financiera' }).waitFor()
      await visible(p, 'Borrador · contabilidad en práctica')
      await fila(/^Efectivo y equivalentes/).getByText(/\$\s?6\.450\.000/).waitFor()
      await fila(/^Depreciación acumulada/).getByText(/−\$\s?40\.000/).waitFor()
      await fila(/^Total activo \$/).getByText(/\$\s?9\.210\.000/).waitFor()
      await fila(/^Resultado del periodo/).getByText(/\$\s?1\.710\.000/).waitFor()
      await fila(/^Total pasivo y patrimonio/).getByText(/\$\s?9\.210\.000/).waitFor()
      // La columna del año anterior va vacía, con su nota.
      await fila(/^Total activo \$/).getByText('—').waitFor()
      await visible(p, 'Primer año de la contabilidad: no hay cifras del año anterior para comparar.')
      await noVisible(p, 'El activo no es igual al pasivo más el patrimonio')
      // Con el marco por definir solo salen los estados comunes.
      const estados = p.getByRole('group', { name: 'Estado financiero' })
      if ((await estados.getByRole('button').allTextContents()).join() !== 'Situación financiera,Resultados,Notas') throw new Error('estados de más')
      await capturaLimpia(p, { path: `${CAPTURAS}/74-estado-situacion-escritorio.png`, fullPage: true })
    })
    await verificar('ui:ef-01 el estado de resultados se descarga con sus cuentas', async () => {
      await p.getByRole('group', { name: 'Estado financiero' }).getByRole('button', { name: 'Resultados' }).click()
      await p.getByRole('heading', { name: 'Estado de resultados' }).waitFor()
      await fila(/^Ingresos de actividades ordinarias/).getByText(/\$\s?3\.200\.000/).waitFor()
      await fila(/^Costos de producción sin asignar/).getByText(/−\$\s?40\.000/).waitFor()
      await fila(/^Utilidad del periodo/).getByText(/\$\s?1\.710\.000/).waitFor()
      await capturaLimpia(p, { path: `${CAPTURAS}/75-estado-resultados-escritorio.png`, fullPage: true })
      const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar' }).click()])
      if (descarga.suggestedFilename() !== `estado-de-resultados-${hoy.slice(0, 7)}.csv`) throw new Error(descarga.suggestedFilename())
      const csv = readFileSync(await descarga.path(), 'utf8')
      for (const linea of [`﻿Renglón;${anio}`, 'Ingresos de actividades ordinarias;3200000', 'Costo de ventas;-1100000', 'Utilidad del periodo;1710000']) {
        if (!csv.split('\r\n').includes(linea)) throw new Error(`falta «${linea}» en\n${csv}`)
      }
    })
    await verificar('ui:ef-01 al imprimir sale solo el estado, con dónde firmar', async () => {
      await p.evaluate(() => {
        window.__impresiones = 0
        window.print = () => { window.__impresiones += 1 }
      })
      await p.getByRole('button', { name: 'Imprimir o PDF' }).click()
      if ((await p.evaluate(() => window.__impresiones)) !== 1) throw new Error('no abrió la impresión')
      await p.emulateMedia({ media: 'print' })
      await p.getByText('Representante legal').waitFor()
      await p.getByRole('heading', { name: 'Estado de resultados' }).waitFor()
      // Un aviso que siga en pantalla no sale en el papel.
      if (await p.locator('[data-sonner-toaster]').first().isVisible().catch(() => false)) throw new Error('al imprimir sale un aviso encima')
      for (const oculto of [p.getByRole('tab', { name: 'Estados' }), p.getByRole('button', { name: 'Imprimir o PDF' }), p.getByText('Contabilidad en práctica', { exact: true })]) {
        if (await oculto.isVisible()) throw new Error('al imprimir sale la navegación')
      }
      await p.screenshot({ path: `${CAPTURAS}/76-estado-impreso.png`, fullPage: true })
      await p.emulateMedia({ media: 'screen' })
    })
    await verificar('ui:ef-01 las notas dicen la fórmula de costo y la vida útil de cada equipo', async () => {
      await p.getByRole('group', { name: 'Estado financiero' }).getByRole('button', { name: 'Notas' }).click()
      await p.getByRole('heading', { name: 'Notas a los estados financieros' }).waitFor()
      await visible(p, /primeras en entrar, primeras en salir/)
      await visible(p, /Congelador horizontal: costo \$\s?2\.400\.000, 60 meses \(5 años\), uso en producción\./)
      await visible(p, /El marco contable \(Grupo 2 o Grupo 3\) está por definir/)
      await capturaLimpia(p, { path: `${CAPTURAS}/77-estado-notas-escritorio.png`, fullPage: true })
      const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar' }).click()])
      if (descarga.suggestedFilename() !== `notas-${hoy.slice(0, 7)}.txt`) throw new Error(descarga.suggestedFilename())
    })
    await verificar('ui:ef-01 con el Grupo 2 aparecen los cambios en el patrimonio y los flujos de efectivo, que concilian', async () => {
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Estados financieros' }).click()
      await p.getByRole('group', { name: 'Marco contable' }).getByRole('button', { name: 'Grupo 2 (NIIF para las PYMES)' }).click()
      await esperar(() => db.ajustes_contables[0].marco_contable === 'grupo2')
      await p.getByRole('tab', { name: 'Estados' }).click()
      const estados = p.getByRole('group', { name: 'Estado financiero' })
      await estados.getByRole('button', { name: 'Cambios en el patrimonio' }).click()
      await p.getByRole('heading', { name: 'Estado de cambios en el patrimonio' }).waitFor()
      await fila(/^Total patrimonio/).getByText(/\$\s?7\.710\.000/).first().waitFor()
      await estados.getByRole('button', { name: 'Flujos de efectivo' }).click()
      await p.getByRole('heading', { name: 'Estado de flujos de efectivo' }).waitFor()
      await fila(/^Depreciación/).getByText(/\$\s?40\.000/).waitFor()
      await fila(/^Efectivo de la operación/).getByText(/\$\s?2\.850\.000/).waitFor()
      await fila(/^Propiedades, planta y equipo/).getByText(/−\$\s?2\.400\.000/).waitFor()
      await fila(/^Efectivo al final/).getByText(/\$\s?6\.450\.000/).waitFor()
      await capturaLimpia(p, { path: `${CAPTURAS}/78-estado-flujos-escritorio.png`, fullPage: true })
    })
    await verificar('ui:ef-01 una cuenta se puede pasar a otro renglón de los estados', async () => {
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Estados financieros' }).click()
      await visible(p, 'Todas las cuentas tienen renglón propio.')
      await p.getByLabel('Buscar una cuenta').fill('513595')
      await p.getByRole('combobox', { name: 'Renglón de 513595 Otros servicios' }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Gastos de ventas' }).click()
      const c = db.cuentas_contables.find((x) => x.codigo === '513595')
      await esperar(() => db.rubros_ef.find((r) => r.id === c.rubro_ef_id)?.codigo === 'gastos_ventas')
      await capturaLimpia(p, { path: `${CAPTURAS}/79-configuracion-estados-escritorio.png`, fullPage: true })
      await p.getByRole('tab', { name: 'Estados' }).click()
      await p.getByRole('group', { name: 'Estado financiero' }).getByRole('button', { name: 'Resultados' }).click()
      await fila(/^Gastos de ventas/).getByText(/−\$\s?350\.000/).waitFor()
    })
    await verificar('ui:ef-01 reabrir el mes deshace el desgaste; quien solo consulta no puede cerrar ni reabrir', async () => {
      await p.getByRole('tab', { name: 'Cierre' }).click()
      await p.getByRole('button', { name: 'Reabrir', exact: true }).click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Reabrir el mes' }).click()
      await visible(p, 'Mes reabierto.')
      if (saldoDe('159205') !== 0 || db.depreciaciones_mes[0].estado !== 'reversada' || db.periodos_contables[0].estado !== 'abierto') {
        throw new Error(JSON.stringify(db.depreciaciones_mes))
      }
      await p.goto(`${BASE}/cuenta`)
      await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
      await p.waitForURL(/\/ingresar/)
      await ingresar(p, 'contadora@monet.test')
      await p.waitForURL(`${BASE}/`)
      await p.goto(`${BASE}/contabilidad?vista=cierre`)
      await p.getByRole('list', { name: 'Meses del año' }).getByText('Abierto').waitFor()
      if (await p.getByRole('button', { name: /Revisar y cerrar|Reabrir|Cerrar el año/ }).count()) throw new Error('la contadora puede cerrar')
      await p.getByRole('tab', { name: 'Equipos', exact: true }).click()
      await p.getByRole('list', { name: 'Equipos' }).getByText('Congelador horizontal').waitFor()
      if (await p.getByRole('button', { name: /Editar|Definir|Agregar un equipo/ }).count()) throw new Error('la contadora puede cambiar equipos')
    })
    await contexto.close()
  }

  // Cierre del año, en el celular: los libros del año pasado, la provisión de renta y el comparativo.
  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    const anio = Number(haceDias(0).slice(0, 4))
    sembrarLibros(db, `${anio - 1}-12-01`)
    Object.assign(db.ajustes_tributarios[0], { regimen_empresa: 'ordinario' })
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const elegirAnio = async (etiqueta, valor) => {
      await p.getByLabel(etiqueta, { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: String(valor) }).click()
    }
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:ef-02 en el celular las nueve pestañas de Contabilidad se alcanzan deslizando', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Arranque', exact: true }).waitFor()
      await p.getByRole('tab', { name: 'Por contabilizar' }).click()
      await p.getByRole('tab', { name: 'Conciliación' }).click()
      await visible(p, 'Todavía no se ha conciliado.')
      await p.getByRole('tab', { name: 'Cierre' }).click()
    })
    await verificar('ui:ef-02 el año no se cierra con meses abiertos; se cierra diciembre', async () => {
      await elegirAnio('Año', anio - 1)
      await visible(p, `Cierre del año ${anio - 1}`)
      await visible(p, 'Queda un mes sin cerrar.')
      if (await p.getByRole('button', { name: `Cerrar el año ${anio - 1}` }).isEnabled()) throw new Error('deja cerrar el año con un mes abierto')
      await p.getByRole('button', { name: 'Revisar y cerrar' }).click()
      await p.getByRole('dialog').getByRole('button', { name: 'Cerrar el mes' }).click()
      await visible(p, 'Mes cerrado.')
      await visible(p, 'Todos los meses están cerrados.')
    })
    await verificar('ui:ef-02 la provisión de renta pide la tarifa confirmada y se registra sobre la utilidad', async () => {
      await visible(p, 'Falta confirmar la tarifa de renta en Configuración › Impuestos.')
      await p.goto(`${BASE}/contabilidad?vista=configuracion&apartado=impuestos`)
      await p.getByRole('button', { name: 'Confirmar la tarifa de renta' }).click()
      await visible(p, 'Tarifa de renta confirmada.')
      if (!db.ajustes_tributarios[0].tarifa_renta_confirmada || db.ajustes_tributarios[0].tarifa_renta !== 35) throw new Error(JSON.stringify(db.ajustes_tributarios[0]))
      await p.goto(`${BASE}/contabilidad?vista=cierre`)
      await elegirAnio('Año', anio - 1)
      await p.getByLabel('Utilidad sobre la que se calcula').waitFor()
      await visible(p, /Impuesto estimado \(35 %\): \$\s?612\.500/)
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/80-cierre-anio-movil.png`, fullPage: true })
      await p.getByRole('button', { name: 'Registrar la provisión' }).click()
      await visible(p, 'Provisión de renta registrada.')
      await visible(p, /Registrada: 35 % de \$\s?1\.750\.000 = \$\s?612\.500\./)
      if (saldoDe('540505') !== 612500 || saldoDe('240405') !== -612500) throw new Error(`saldos ${saldoDe('540505')} ${saldoDe('240405')}`)
    })
    await verificar('ui:ef-02 cerrar el año deja en cero ingresos, costos y gastos y lleva la utilidad al patrimonio', async () => {
      await p.getByRole('button', { name: `Cerrar el año ${anio - 1}` }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText(/la utilidad de \$\s?1\.137\.500 pasa al patrimonio/).waitFor()
      await dialogo.getByRole('button', { name: 'Cerrar el año' }).click()
      await visible(p, 'Año cerrado.')
      await visible(p, /Año cerrado el /)
      await p.getByRole('button', { name: 'Reabrir el año' }).waitFor()
      for (const codigo of ['412001', '612001', '513595', '540505']) if (saldoDe(codigo) !== 0) throw new Error(`${codigo} quedó con saldo ${saldoDe(codigo)}`)
      if (saldoDe('360505') !== -1137500 || db.cierres_anuales[0].resultado !== 1137500) throw new Error(`utilidad ${saldoDe('360505')}`)
      if (db.periodos_contables.filter((x) => x.anio === anio - 1 && x.estado === 'cerrado').length !== 12) throw new Error('no cerró los doce meses')
      await capturaLimpia(p, { path: `${CAPTURAS}/81-anio-cerrado-movil.png`, fullPage: true })
      // Un mes de un año cerrado no se reabre.
      await p.getByRole('list', { name: 'Meses del año' }).getByRole('button', { name: 'Reabrir' }).last().click()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Reabrir el mes' }).click()
      await p.getByRole('alertdialog').getByText(`El año ${anio - 1} ya está cerrado. Reabre primero el año.`).waitFor()
      await p.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click()
    })
    await verificar('ui:ef-02 los estados del año siguiente traen el año cerrado al lado y siguen cuadrando', async () => {
      await p.getByRole('tab', { name: 'Estados' }).click()
      await p.getByRole('heading', { name: 'Estado de situación financiera' }).waitFor()
      // Hasta diciembre, para comparar los dos años completos sin depender del día en que corre la prueba.
      await elegirAnio('Hasta el mes', 'diciembre')
      const total = p.getByRole('row', { name: /^Total pasivo y patrimonio/ })
      await total.getByText(/9\.250\.000/).first().waitFor()
      if ((await total.getByRole('cell').allTextContents()).map((t) => t.replace(/\s/g, ' ')).join('|') !== '$ 9.250.000|$ 9.250.000') {
        throw new Error((await total.getByRole('cell').allTextContents()).join('|'))
      }
      // La utilidad del año cerrado ya es resultado acumulado, no del periodo.
      const acumulados = p.getByRole('row', { name: /^Resultados acumulados/ })
      await acumulados.getByText(/\$\s?1\.137\.500/).first().waitFor()
      await noVisible(p, 'Primer año de la contabilidad')
      await noVisible(p, 'El activo no es igual al pasivo más el patrimonio')
      await capturaLimpia(p, { path: `${CAPTURAS}/82-estados-movil.png`, fullPage: true })
      await elegirAnio('Año', anio - 1)
      await p.getByRole('group', { name: 'Estado financiero' }).getByRole('button', { name: 'Resultados' }).click()
      // El cierre no borra el estado de resultados del año.
      await p.getByRole('row', { name: /^Utilidad del periodo/ }).getByText(/\$\s?1\.137\.500/).waitFor()
      await visible(p, 'Primer año de la contabilidad: no hay cifras del año anterior para comparar.')
    })
    await contexto.close()
  }

  // =========================================================================
  // Fase 8: conciliación bancaria
  // =========================================================================
  // En el computador: se carga el extracto, se explica lo que no cruza, se cierra y queda el informe.
  {
    const { contexto, p, db } = await nuevoContexto(navegador, escritorio)
    const { anio, dia, fin, dmy } = mesPasado()
    const hoy = haceDias(0)
    db.ajustes_contables[0].fecha_inicio_contable = dia(1)
    sembrarBanco(db, [
      ['RC', dia(3), 'Aporte de capital', '310505', 6_000_000],
      ['CE', dia(8), 'Arriendo del local', '513595', -800_000],
      ['VE', dia(12), 'Ventas por transferencia', '412001', 1_250_000],
      ['RC', dia(14), 'Venta a Café Amada Mía', '412001', 200_000],
      ['RC', dia(14), 'Venta a Los Arrayanes', '412001', 300_000],
      ['CE', dia(17), 'Pago al proveedor de leche', '220505', -430_000],
      ['CE', dia(26), 'Servicios públicos', '513595', -180_000],
    ])
    const extracto = archivoCsv('extracto-banco.csv', [
      'Fecha;Movimiento;Oficina;Valor;Saldo',
      `${dmy(dia(3))};CONSIGNACION SOCIO;Principal;6.000.000,00;6.000.000,00`,
      `${dmy(dia(8))};PAGO ARRIENDO;Principal;-800.000,00;5.200.000,00`,
      `${dmy(dia(12))};TRANSFERENCIA RECIBIDA;Virtual;1.250.000,00;6.450.000,00`,
      `${dmy(dia(15))};ABONO NEQUI;Virtual;500.000,00;6.950.000,00`,
      `${dmy(dia(19))};PAGO PROVEEDOR;Virtual;-430.000,00;6.520.000,00`,
      `${dmy(dia(19))};GMF 4X1000;Virtual;-1.720,00;6.518.280,00`,
    ])
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const banco = p.getByRole('list', { name: 'Movimientos del banco' })
    const resumen = p.getByRole('group', { name: 'Resumen de la conciliación' })
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:con-01 la pestaña Conciliación cabe con las otras nueve y muestra solo los bancos', async () => {
      await p.goto(`${BASE}/contabilidad`)
      await p.getByRole('tab', { name: 'Conciliación' }).click()
      await visible(p, 'Todavía no se ha conciliado.')
      await visible(p, 'Descarga del banco los movimientos del mes en Excel o CSV y cárgalos aquí.')
      await noVisible(p, 'Caja menor (efectivo)')
      const pestanas = p.getByRole('tab')
      if ((await pestanas.count()) !== 10) throw new Error(`hay ${await pestanas.count()} pestañas`)
      const ultima = await pestanas.last().boundingBox()
      if (ultima.x + ultima.width > 1280) throw new Error('las pestañas no caben en el computador')
    })
    await verificar('ui:con-01 al cargar el extracto se dice una vez qué es cada columna y se empareja solo', async () => {
      await p.getByRole('button', { name: 'Cargar extracto' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Archivo del extracto (Excel o CSV)').setInputFiles(extracto)
      // «Movimiento» no se reconoce como descripción: hay que decirlo.
      await hoja.getByText('Di cuál columna trae la descripción.').waitFor()
      if (await hoja.getByRole('button', { name: 'Cargar y emparejar' }).isEnabled()) throw new Error('deja cargar sin saber cuál es la descripción')
      await hoja.getByLabel('Descripción', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'B · Movimiento' }).click()
      const leido = hoja.getByRole('region', { name: 'Así se leyó el archivo' })
      await leido.getByText('CONSIGNACION SOCIO').waitFor()
      await leido.getByText('…y 2 más.').waitFor()
      // El periodo y los saldos se proponen: el mes del archivo y la columna de saldo.
      if ((await hoja.getByLabel('Extracto desde').inputValue()) !== dia(1) || (await hoja.getByLabel('Hasta', { exact: true }).inputValue()) !== fin) {
        throw new Error(`propone ${await hoja.getByLabel('Extracto desde').inputValue()} a ${await hoja.getByLabel('Hasta', { exact: true }).inputValue()}`)
      }
      await noVisible(p, 'Los saldos no cuadran con los movimientos')
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/83-cargar-extracto-escritorio.png` })
      await hoja.getByRole('button', { name: 'Cargar y emparejar' }).click()
      await visible(p, 'Extracto cargado: se emparejaron 4 de 6 movimientos.')
      await p.waitForURL(/extracto=1/)
      const e = db.extractos_bancarios[0]
      if (e.saldo_inicial !== 0 || e.saldo_final !== 6518280 || e.desde !== dia(1) || e.hasta !== fin) throw new Error(JSON.stringify(e))
      if (db.extracto_lineas.length !== 6 || db.conciliacion_partidas.length !== 4 || db.conciliacion_partidas.some((x) => !x.automatico)) {
        throw new Error(JSON.stringify(db.conciliacion_partidas))
      }
      if (db.cuentas_tesoreria[1].formato_extracto?.descripcion !== 1 || db.cuentas_tesoreria[1].formato_extracto?.valor !== 3) {
        throw new Error(JSON.stringify(db.cuentas_tesoreria[1].formato_extracto))
      }
    })
    await verificar('ui:con-01 lo emparejado se ve con su comprobante y lo demás queda «sin origen»', async () => {
      await p.getByRole('heading', { name: /^Banco · .* Abierta$/ }).waitFor()
      // De entrada solo lo que falta por explicar.
      await banco.getByText('ABONO NEQUI').waitFor()
      await banco.getByText('GMF 4X1000').waitFor()
      if ((await banco.getByText('Sin origen').count()) !== 2 || (await banco.getByText('Explicado').count()) !== 0) throw new Error('no filtra lo que falta')
      await p.getByRole('button', { name: 'Todos (6)' }).click()
      await banco.getByText('CONSIGNACION SOCIO').waitFor()
      if ((await banco.getByText('Explicado').count()) !== 4) throw new Error(`explicados: ${await banco.getByText('Explicado').count()}`)
      // El pago al proveedor salió del banco dos días después de registrarlo: cruza por fecha cercana.
      await p.getByRole('list', { name: 'Lo que explica PAGO PROVEEDOR' }).getByText(/CE-2 · Pago al proveedor de leche · .* · emparejado solo/).waitFor()
      const libros = p.getByRole('list', { name: 'Movimientos de los libros sin cruzar' })
      for (const texto of ['Venta a Café Amada Mía', 'Venta a Los Arrayanes', 'Servicios públicos']) await libros.getByText(texto).waitFor()
      if ((await libros.getByRole('listitem').count()) !== 3) throw new Error('libros sin cruzar')
      await visible(p, /2 movimientos del banco por explicar \(\$\s?498\.280\)\./)
      if (await p.getByRole('button', { name: 'Cerrar la conciliación' }).isEnabled()) throw new Error('deja cerrar con movimientos sin explicar')
      await p.getByRole('heading', { name: 'Contabilidad', exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/84-conciliacion-escritorio.png`, fullPage: true })
    })
    await verificar('ui:con-01 el 4×1000 se registra desde aquí, confirmando la cuenta la primera vez', async () => {
      await p.getByRole('button', { name: 'Explicar GMF 4X1000' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('¿Qué fue este movimiento?').waitFor()
      await hoja.getByLabel('Qué fue').click()
      // Es una salida: no se ofrecen los motivos de plata que entra.
      if (await p.getByRole('listbox').getByRole('option', { name: 'Pago de un cliente' }).count()) throw new Error('ofrece un motivo de entrada')
      await p.getByRole('listbox').getByRole('option', { name: 'Impuesto 4×1000' }).click()
      await hoja.getByText('Cuenta contable (por confirmar)').waitFor()
      await hoja.getByText(/La cuenta propuesta es provisional/).waitFor()
      await hoja.getByText(/530505/).first().waitFor()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/85-clasificar-banco-escritorio.png` })
      await hoja.getByRole('button', { name: 'Confirmar la cuenta y registrar' }).click()
      await visible(p, 'Registrado. El movimiento quedó explicado.')
      await p.getByRole('list', { name: 'Lo que explica GMF 4X1000' }).getByText('NB-1 · Impuesto 4×1000').waitFor()
      const nota = db.comprobantes.find((c) => c.tipo === 'NB')
      if (!nota || nota.fecha !== dia(19) || nota.origen_tabla !== 'extracto_clasificaciones' || saldoDe('530505') !== 1720) throw new Error(JSON.stringify(nota))
      const reglas = db.reglas_contables.filter((r) => r.por_confirmar).map((r) => r.evento).sort().join()
      if (reglas !== 'gasto_bancario,rendimiento_bancario') throw new Error(`por confirmar: ${reglas}`)
    })
    await verificar('ui:con-01 un abono que son dos ventas se empareja a mano', async () => {
      await p.getByRole('button', { name: 'Explicar ABONO NEQUI' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByRole('button', { name: 'Ya está registrado (2)' }).click()
      await hoja.getByRole('checkbox', { name: /Venta a Café Amada Mía/ }).click()
      await hoja.getByText(/Marcado: \$\s?200\.000\. Quedarían \$\s?300\.000 por explicar\./).waitFor()
      await hoja.getByRole('checkbox', { name: /Venta a Los Arrayanes/ }).click()
      await hoja.getByText('Explica todo el movimiento.', { exact: false }).waitFor()
      await hoja.getByRole('button', { name: 'Emparejar', exact: true }).click()
      await visible(p, 'Emparejado.')
      if ((await p.getByRole('list', { name: 'Lo que explica ABONO NEQUI' }).getByRole('listitem').count()) !== 2) throw new Error('no quedaron las dos ventas')
      await visible(p, '6 movimientos, todos explicados.')
      await visible(p, 'Cuadra: el saldo del extracto es el de los libros con sus partidas.')
      // Lo registrado que el banco aún no trae queda como partida del informe.
      await resumen.getByText(/CE-3 · Servicios públicos/).waitFor()
      if (!(await p.getByRole('button', { name: 'Cerrar la conciliación' }).isEnabled())) throw new Error('no deja cerrar con todo explicado')
    })
    await verificar('ui:con-01 el cierre de mes avisa que falta conciliar el banco y deja cerrar', async () => {
      await p.getByRole('tab', { name: 'Cierre' }).click()
      if (anio !== Number(hoy.slice(0, 4))) {
        await p.getByLabel('Año', { exact: true }).click()
        await p.getByRole('listbox').getByRole('option', { name: String(anio) }).click()
      }
      await p.getByRole('button', { name: 'Revisar y cerrar' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Falta conciliar el banco').waitFor()
      await hoja.getByText(/Banco no se ha conciliado\. Conviene conciliar antes de cerrar, pero el mes se puede cerrar igual\./).waitFor()
      await hoja.getByRole('link', { name: 'Ir a Conciliación' }).waitFor()
      await hoja.getByRole('button', { name: 'Cerrar el mes' }).click()
      await visible(p, 'Mes cerrado.')
      if (db.periodos_contables.find((x) => x.anio === anio).estado !== 'cerrado') throw new Error('no cerró el mes')
    })
    await verificar('ui:con-01 se cierra la conciliación: el informe cuadra, se descarga y ya no se cambia', async () => {
      await p.getByRole('tab', { name: 'Conciliación' }).click()
      await p.getByRole('button', { name: 'Continuar la conciliación' }).click()
      await p.getByRole('button', { name: 'Cerrar la conciliación' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText('¿Cerrar la conciliación?').waitFor()
      await dialogo.getByRole('button', { name: 'Cerrar la conciliación' }).click()
      await visible(p, 'Conciliación cerrada.')
      await p.getByRole('heading', { name: /^Banco · .* Cerrada$/ }).waitFor()
      const textos = (await resumen.innerText()).replace(/\s+/g, ' ')
      for (const esperado of ['Saldo en los libros $ 6.338.280', 'Saldo conciliado $ 6.518.280', 'Saldo según el extracto $ 6.518.280', 'Diferencia $ 0']) {
        if (!textos.includes(esperado)) throw new Error(`falta «${esperado}» en: ${textos}`)
      }
      if (await p.getByRole('button', { name: /^(Explicar|Deshacer|Eliminar|Volver a emparejar)/ }).count()) throw new Error('una conciliación cerrada se puede cambiar')
      await p.getByRole('button', { name: 'Reabrir' }).waitFor()
      const [descarga] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar' }).click()])
      const texto = (await (await import('node:fs/promises')).readFile(await descarga.path())).toString('utf8')
      if (descarga.suggestedFilename() !== `conciliacion-banco-${fin}.csv`) throw new Error(descarga.suggestedFilename())
      for (const esperado of ['Estado;Cerrada', 'Saldo conciliado;;;;6518280', `;${dia(26)};CE-3;Servicios públicos;180000`, `Explicado;${dia(15)};RC-2 RC-3;ABONO NEQUI;500000`]) {
        if (!texto.includes(esperado)) throw new Error(`falta «${esperado}» en:\n${texto}`)
      }
      const e = db.extractos_bancarios[0]
      if (e.estado !== 'cerrada' || e.resumen.diferencia !== 0 || e.resumen.en_libros_no_banco.total !== -180000) throw new Error(JSON.stringify(e.resumen))
      await capturaLimpia(p, { path: `${CAPTURAS}/86-conciliacion-cerrada-escritorio.png`, fullPage: true })
    })
    await verificar('ui:con-01 el siguiente extracto recuerda las columnas y arranca donde terminó el anterior', async () => {
      await p.getByRole('button', { name: 'Extractos' }).click()
      await visible(p, /Conciliado hasta el /)
      await p.getByRole('list', { name: 'Extractos de Banco' }).getByText('Cerrada').waitFor()
      await p.getByRole('button', { name: 'Cargar extracto' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Archivo del extracto (Excel o CSV)').setInputFiles(archivoCsv('extracto-banco-2.csv', [
        'Fecha;Movimiento;Oficina;Valor;Saldo', `${dmy(hoy)};ABONO INTERESES;Virtual;350,00;6.518.630,00`]))
      await hoja.getByText('Las columnas se leen como la última vez.', { exact: false }).waitFor()
      if (await hoja.getByText('Qué es cada columna').count()) throw new Error('vuelve a preguntar las columnas')
      await hoja.getByText('Es el saldo final del extracto anterior.').waitFor()
      if (await hoja.getByLabel('Saldo inicial').isEnabled()) throw new Error('deja cambiar el saldo inicial')
      if ((await hoja.getByLabel('Extracto desde').inputValue()) !== `${hoy.slice(0, 8)}01`) throw new Error(await hoja.getByLabel('Extracto desde').inputValue())
      await hoja.getByRole('button', { name: 'Cargar y emparejar' }).click()
      await visible(p, 'Extracto cargado: se emparejaron 0 de 1 movimiento.')
      await banco.getByText('ABONO INTERESES').waitFor()
      if (db.extractos_bancarios.length !== 2 || db.extracto_lineas.some((l) => l.tipo === 'saldo_inicial')) throw new Error(JSON.stringify(db.extractos_bancarios))
    })
    await verificar('ui:con-01 en Reglas los motivos del banco sin confirmar se ven «Por confirmar»', async () => {
      await p.getByRole('tab', { name: 'Configuración' }).click()
      await p.getByRole('button', { name: 'Reglas', exact: true }).click()
      await p.getByText('Por confirmar', { exact: true }).first().waitFor()
      if ((await p.getByText('Por confirmar', { exact: true }).count()) !== 2) throw new Error(`por confirmar: ${await p.getByText('Por confirmar', { exact: true }).count()}`)
      await p.getByRole('button', { name: 'Confirmar esta cuenta' }).first().waitFor()
    })
    await verificar('ui:con-01 quien solo consulta ve las conciliaciones y el informe, sin acciones', async () => {
      await p.goto(`${BASE}/cuenta`)
      await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
      await p.waitForURL(/\/ingresar/)
      await ingresar(p, 'contadora@monet.test')
      await p.waitForURL(`${BASE}/`)
      await p.goto(`${BASE}/contabilidad?vista=conciliacion`)
      const lista = p.getByRole('list', { name: 'Extractos de Banco' })
      await lista.getByText('Abierta').waitFor()
      if (await p.getByRole('button', { name: /Cargar extracto|Continuar la conciliación/ }).count()) throw new Error('la contadora puede cargar extractos')
      await lista.getByRole('button', { name: /Abierta/ }).click()
      await banco.getByText('ABONO INTERESES').waitFor()
      await banco.getByText('Sin origen').waitFor()
      if (await p.getByRole('button', { name: /^(Explicar|Deshacer|Eliminar|Volver a emparejar|Cerrar la conciliación|Reabrir)/ }).count()) {
        throw new Error('la contadora puede cambiar la conciliación')
      }
      await p.getByRole('button', { name: 'Extractos' }).click()
      await lista.getByRole('button', { name: /Cerrada/ }).click()
      await visible(p, 'Cuadra: el saldo del extracto es el de los libros con sus partidas.')
      await p.getByRole('button', { name: 'Descargar' }).waitFor()
    })
    await contexto.close()
  }

  // En el celular: un pago de un cliente que solo aparece en el banco se registra desde la conciliación, y se deshace.
  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    const { dia, fin, dmy } = mesPasado()
    db.ajustes_contables[0].fecha_inicio_contable = dia(1)
    db.pedidos.push({ id: 1, cliente_id: 1, fecha_pedido: `${dia(5)}T15:00:00Z`, fecha_solicitada: null, estado: 'entregado', notas: null, origen: 'interno',
      total: 150000, precio_pendiente: false })
    sembrarBanco(db, [['RC', dia(3), 'Aporte de capital', '310505', 2_000_000]])
    const saldoDe = (codigo) => {
      const id = db.cuentas_contables.find((c) => c.codigo === codigo).id
      return db.comprobante_lineas.filter((l) => l.cuenta_id === id).reduce((t, l) => t + l.debito - l.credito, 0)
    }
    const banco = p.getByRole('list', { name: 'Movimientos del banco' })
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:con-02 en el celular se carga un extracto que trae lo que entra y lo que sale en dos columnas', async () => {
      await p.goto(`${BASE}/contabilidad?vista=conciliacion`)
      await p.getByRole('button', { name: 'Cargar extracto' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Archivo del extracto (Excel o CSV)').setInputFiles(archivoCsv('movimientos.csv', [
        'Fecha,Descripción,Débitos,Créditos',
        `${dmy(dia(3))},CONSIGNACION SOCIO,,"2,000,000.00"`,
        `${dmy(dia(10))},TRANSFERENCIA DE PARGO ROJO,,"100,000.00"`,
      ]))
      await hoja.getByRole('region', { name: 'Así se leyó el archivo' }).getByText('TRANSFERENCIA DE PARGO ROJO').waitFor()
      // El archivo no trae saldos: se escriben como aparecen en el extracto.
      await hoja.getByText('Escribe el saldo inicial y el saldo final, como aparecen en el extracto.').waitFor()
      await hoja.getByLabel('Saldo inicial').fill('0')
      await hoja.getByLabel('Saldo final').fill('2000000')
      await hoja.getByText('Los saldos no cuadran con los movimientos').waitFor()
      await hoja.getByText(/sobran \$\s?100\.000/).waitFor()
      await hoja.getByLabel('Saldo final').fill('2100000')
      await hoja.getByRole('button', { name: 'Cargar y emparejar' }).click()
      await visible(p, 'Extracto cargado: se emparejaron 1 de 2 movimientos.')
      await banco.getByText('TRANSFERENCIA DE PARGO ROJO').waitFor()
      if (db.extractos_bancarios[0].hasta !== fin || db.cuentas_tesoreria[1].formato_extracto?.decimal !== '.') throw new Error(JSON.stringify(db.cuentas_tesoreria[1].formato_extracto))
    })
    await verificar('ui:con-02 el pago de un cliente se registra desde la conciliación y baja lo que debe el pedido', async () => {
      await p.getByRole('button', { name: 'Explicar TRANSFERENCIA DE PARGO ROJO' }).click()
      const hoja = p.getByRole('dialog')
      await hoja.getByLabel('Qué fue').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Pago de un cliente' }).click()
      await hoja.getByLabel('Pedido', { exact: true }).click()
      await p.getByRole('option', { name: /#1 · Restaurante Pargo Rojo/ }).click()
      await hoja.getByText(/Debe \$\s?150\.000\./).waitFor()
      // Al banco entran Nequi, Daviplata, Transferencia y Tarjeta: hay que decir cuál fue.
      await hoja.getByLabel('Cómo pagó').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transferencia' }).click()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/87-pago-cliente-conciliacion-movil.png` })
      await hoja.getByRole('button', { name: 'Registrar', exact: true }).click()
      await visible(p, 'Registrado. El movimiento quedó explicado.')
      await visible(p, '2 movimientos, todos explicados.')
      const m = db.movimientos_financieros[0]
      if (!m || m.pedido_id !== 1 || m.valor !== 100000 || m.fecha !== dia(10) || m.tipo !== 'ingreso') throw new Error(JSON.stringify(m))
      if (saldoDe('130505') !== -100000 || saldoDe('111005') !== 2100000) throw new Error(`cartera ${saldoDe('130505')} banco ${saldoDe('111005')}`)
      await p.getByRole('button', { name: 'Resumen', exact: true }).click()
      await visible(p, 'Cuadra: el saldo del extracto es el de los libros con sus partidas.')
      await p.getByRole('heading', { name: 'Contabilidad', exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/88-conciliacion-movil.png`, fullPage: true })
    })
    await verificar('ui:con-02 deshacer borra el pago que se registró desde aquí y el movimiento vuelve a quedar sin origen', async () => {
      // Con todo explicado no hay filtro: se ven todos los movimientos.
      await p.getByRole('button', { name: 'Banco', exact: true }).click()
      await p.getByRole('button', { name: 'Deshacer TRANSFERENCIA DE PARGO ROJO' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText('El movimiento vuelve a quedar sin explicar y se deshace lo que se registró desde aquí.').waitFor()
      await dialogo.getByRole('button', { name: 'Deshacer' }).click()
      await visible(p, 'Deshecho.')
      await banco.getByText('Sin origen').waitFor()
      if (db.movimientos_financieros.length !== 0 || db.extracto_clasificaciones.length !== 0 || saldoDe('130505') !== 0 || saldoDe('111005') !== 2000000) {
        throw new Error(`cartera ${saldoDe('130505')} banco ${saldoDe('111005')}`)
      }
      if (await p.getByRole('button', { name: 'Cerrar la conciliación' }).isEnabled()) throw new Error('deja cerrar con un movimiento sin explicar')
    })
    await contexto.close()
  }

  // Fase 9: facturación electrónica con InstaPOS (aquí, uno de mentira que corre la lógica real de la función).
  {
    const { contexto, p, db, control, escrituras } = await nuevoContexto(navegador, escritorio)
    const { anio, dia } = mesPasado()
    db.uvt[0].confirmado = true
    // El helado no lleva impuestos (respuesta ya dada) y el primer cliente tiene NIT; el segundo no tiene documento.
    db.producto_impuestos.push(...[1, 2].map((impuesto_id) => ({ id: impuesto_id, producto_id: 1, canal: 'mayorista', impuesto_id, desde: '2026-01-01', aplica: false })))
    Object.assign(db.terceros.find((t) => t.cliente_id === 1), { tipo_documento: 'NIT', numero_documento: '900123456', digito_verificacion: 8 })
    const pedido = (id, cliente_id, estado, fecha) => {
      db.pedidos.push({ id, cliente_id, fecha_pedido: `${fecha}T15:00:00Z`, fecha_solicitada: null, estado, notas: null, origen: 'interno', total: 150000, precio_pendiente: false, facturar_a: null })
      db.pedido_lineas.push({ id, pedido_id: id, presentacion_id: 1, cantidad: 30, precio_unitario: 5000, precio_manual: true, regla_precio_id: null, subtotal: 150000 })
    }
    pedido(1, 1, 'listo', haceDias(1))
    pedido(2, 2, 'listo', haceDias(1))
    // Una venta del mes pasado, entregada antes de encender la facturación.
    pedido(3, 3, 'entregado', dia(10))
    db.pedido_historial.push({ id: 1, pedido_id: 3, estado_anterior: 'listo', estado_nuevo: 'entregado', nota: null, creado_en: `${dia(10)}T17:00:00Z` })
    sembrarBanco(db, [['RC', dia(3), 'Aporte de capital', '310505', 2_000_000]])
    db.movimientos_inventario.push({ id: 1, fecha: dia(1), tipo: 'produccion', presentacion_id: 1, insumo_id: null, cantidad: 200, motivo: null, produccion_id: 1, pedido_id: null, client_uuid: null, creado_en: `${dia(1)}T12:00:00Z` })
    const doc = (pedidoId) => db.documentos_electronicos.find((d) => d.pedido_id === pedidoId && d.estado !== 'descartado' && d.anulado_en == null)
    const llamadas = () => escrituras.filter((e) => e.metodo === 'FUNCION' && e.tabla === 'facturar').length
    const tarjeta = p.locator('[data-tarjeta="factura"]')
    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)

    await verificar('ui:fe-01 apagada: entregar no pregunta nada de facturas y nadie llama a InstaPOS', async () => {
      await p.goto(`${BASE}/pedidos/1`)
      await p.getByRole('button', { name: 'Marcar como entregado' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText('Fecha del cambio').waitFor()
      if (await dialogo.getByText('¿A nombre de quién va la factura?').count()) throw new Error('pregunta por la factura estando apagada')
      await dialogo.getByRole('button', { name: 'Cancelar' }).click()
      if (await tarjeta.count()) throw new Error('se ve la tarjeta de factura')
      if (llamadas() !== 0) throw new Error('se llamó a la función de facturar')
    })
    await verificar('ui:fe-01 la administración la enciende: ningún valor viene puesto y sin lo mínimo no enciende', async () => {
      await p.goto(`${BASE}/contabilidad?vista=configuracion&apartado=facturacion`)
      const apartado = p.locator('[data-apartado="facturacion"]')
      await apartado.getByText('Facturación electrónica apagada').waitFor()
      for (const etiqueta of ['Facturar las ventas desde', 'Tope del POS electrónico (en UVT)', 'Plazo de las ventas a crédito (días)', 'NIT', 'Efectivo']) {
        const valor = await apartado.getByLabel(etiqueta, { exact: true }).inputValue()
        if (valor !== '') throw new Error(`«${etiqueta}» viene con ${valor}`)
      }
      await apartado.getByRole('button', { name: 'Encender' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByRole('button', { name: 'Sí, encender' }).click()
      await dialogo.getByText('Indica desde qué fecha se piden los documentos.').waitFor()
      await dialogo.getByRole('button', { name: 'Cancelar' }).click()
      if (db.ajustes_facturacion[0].activa) throw new Error('encendió sin datos')

      await apartado.getByLabel('Facturar las ventas desde').fill(dia(1))
      await apartado.getByLabel('Tope del POS electrónico (en UVT)').fill('5')
      await apartado.getByLabel('Plazo de las ventas a crédito (días)').fill('30')
      await apartado.getByLabel('Medio de pago de las ventas a crédito, en InstaPOS').fill('Crédito')
      await apartado.getByLabel('NIT', { exact: true }).fill('NIT')
      await apartado.getByLabel('Cédula de ciudadanía').fill('CC')
      await apartado.getByLabel('Efectivo', { exact: true }).fill('Efectivo')
      await apartado.getByRole('button', { name: 'Probar la conexión con InstaPOS' }).click()
      await visible(p, 'InstaPOS responde y la llave sirve.')
      await apartado.getByRole('button', { name: 'Encender' }).click()
      await dialogo.getByText(/son documentos reales, con validez fiscal/).waitFor()
      await dialogo.getByText(/no se piden solas/).waitFor()
      await dialogo.getByRole('button', { name: 'Sí, encender' }).click()
      await visible(p, 'Facturación electrónica encendida.')
      await apartado.getByText('Facturación electrónica encendida').waitFor()
      const a = db.ajustes_facturacion[0]
      if (!a.activa || a.desde !== dia(1) || a.tope_pos_uvt !== 5 || a.plazo_credito_dias !== 30 || a.tipos_documento.NIT !== 'NIT') throw new Error(JSON.stringify(a))
      // Encender no pide sola la factura de la venta que ya estaba entregada.
      if (db.documentos_electronicos.length !== 0 || control.instapos.size !== 0) throw new Error('encender pidió facturas')
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/89-facturacion-configuracion-escritorio.png`, fullPage: true })
    })
    await verificar('ui:fe-01 con InstaPOS caído el pedido queda entregado igual y la factura «en camino»', async () => {
      control.fallarFacturar = true
      await p.goto(`${BASE}/pedidos/1`)
      await p.getByRole('button', { name: 'Marcar como entregado' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText('¿A nombre de quién va la factura?').waitFor()
      await dialogo.getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Elige a nombre de quién va la factura.')
      if (db.pedidos[0].estado !== 'listo') throw new Error('entregó sin elegir')
      await dialogo.getByLabel('Restaurante Pargo Rojo').check()
      await p.waitForTimeout(200)
      await capturaLimpia(p, { path: `${CAPTURAS}/90-entregar-factura-a-nombre-de-escritorio.png` })
      await dialogo.getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Pedido #1: entregado.')
      await tarjeta.getByText('Factura en camino').waitFor()
      await tarjeta.getByText('InstaPOS no respondió. Se vuelve a intentar solo.').waitFor()
      await tarjeta.getByText('A nombre de Restaurante Pargo Rojo.').waitFor()
      const d = doc(1)
      if (db.pedidos[0].estado !== 'entregado' || db.pedidos[0].facturar_a !== 'cliente') throw new Error(JSON.stringify(db.pedidos[0]))
      if (!db.movimientos_inventario.some((m) => m.pedido_id === 1 && m.tipo === 'venta' && m.cantidad === -30)) throw new Error('no descontó el inventario')
      if (d.estado !== 'pendiente' || d.intentos !== 1 || control.instapos.size !== 0) throw new Error(JSON.stringify(d))
      // La solicitud quedó congelada: factura a crédito al NIT del cliente, con el plazo general.
      const s = d.solicitud
      if (s.type !== 'electronic-invoice' || s.source_id !== d.client_uuid || s.customer.document_number !== '900123456' || s.customer.document_type !== 'NIT'
        || s.items[0].quantity !== 30 || s.items[0].unit_price !== 5000 || s.payment.form !== 'credit' || s.payment.methods[0].name !== 'Crédito'
        || s.payment.methods[0].amount !== 150000) throw new Error(JSON.stringify(s))
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/91-pedido-factura-en-camino-escritorio.png`, fullPage: true })
    })
    await verificar('ui:fe-01 si InstaPOS la emitió pero la respuesta se perdió, al reintentar no se duplica y queda lista', async () => {
      const congelada = JSON.stringify(doc(1).solicitud)
      control.fallarFacturar = 'respuesta'
      await tarjeta.getByRole('button', { name: 'Volver a intentar' }).click()
      await esperar(() => control.instapos.size === 1)
      await tarjeta.getByText('Factura en camino').waitFor()
      if (doc(1).estado !== 'pendiente') throw new Error(doc(1).estado)
      control.fallarFacturar = false
      await tarjeta.getByRole('button', { name: 'Volver a intentar' }).click()
      await tarjeta.getByText('Factura lista · N.º FE-1').waitFor()
      await tarjeta.getByText('cufe-de-prueba-1').waitFor()
      const d = doc(1)
      if (control.instapos.size !== 1 || db.documentos_electronicos.filter((x) => x.pedido_id === 1).length !== 1) throw new Error('hay más de un documento')
      if (d.estado !== 'aceptado' || d.numero !== 'FE-1' || d.total !== 150000 || JSON.stringify(d.solicitud) !== congelada) throw new Error(JSON.stringify(d))
      if (await tarjeta.getByRole('button', { name: /Volver a intentar|Cambiar a/ }).count()) throw new Error('una factura lista todavía se puede cambiar')
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/92-pedido-factura-lista-escritorio.png`, fullPage: true })
    })
    await verificar('ui:fe-01 si al cliente le falta el documento, el pedido se entrega igual y dice qué falta; a consumidor final sale como POS', async () => {
      await p.goto(`${BASE}/pedidos/2`)
      await p.getByRole('button', { name: 'Marcar como entregado' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByLabel('Café Amada Mía').check()
      await dialogo.getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Pedido #2: entregado.')
      await tarjeta.getByText('Falta un dato para la factura').waitFor()
      await tarjeta.getByText('A Café Amada Mía le falta el documento (cédula o NIT). Complétalo o elige consumidor final.').waitFor()
      if (db.pedidos[1].estado !== 'entregado' || doc(2).estado !== 'falta_dato' || doc(2).intentos !== 0 || control.instapos.size !== 1) throw new Error(JSON.stringify(doc(2)))
      // En Inicio aparece la alerta, con el motivo.
      await p.goto(`${BASE}/`)
      const alerta = p.locator('[data-lista="facturas-por-revisar"]')
      await alerta.getByText('Pedido #2 · Falta un dato para la factura').waitFor()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/93-inicio-facturas-por-revisar-escritorio.png`, fullPage: true })
      await alerta.getByRole('link').first().click()
      await p.waitForURL(`${BASE}/pedidos/2`)
      await tarjeta.getByRole('button', { name: 'Cambiar a Consumidor final' }).click()
      await visible(p, 'La factura va a nombre de Consumidor final.')
      // 150.000 no pasa del tope (5 UVT): POS electrónico, sin datos del cliente.
      await tarjeta.getByText('POS electrónico listo · N.º POS-2').waitFor()
      const d = doc(2)
      if (d.tipo !== 'pos' || d.solicitud.type !== 'pos' || 'customer' in d.solicitud || control.instapos.size !== 2) throw new Error(JSON.stringify(d))
    })
    await verificar('ui:fe-02 la venta que quedó sin factura sale en Por contabilizar e impide cerrar su mes', async () => {
      await p.goto(`${BASE}/contabilidad`)
      const lista = p.locator('[data-lista="ventas-sin-factura"]')
      await p.getByRole('heading', { name: 'Documentos electrónicos' }).waitFor()
      await visible(p, '1 venta sin factura')
      await lista.getByRole('link', { name: 'Pedido #3' }).waitFor()
      await lista.getByText(/No se ha pedido su factura\./).waitFor()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/94-documentos-electronicos-por-contabilizar-escritorio.png`, fullPage: true })

      await p.getByRole('tab', { name: 'Cierre' }).click()
      if (anio !== Number(haceDias(0).slice(0, 4))) {
        await p.getByLabel('Año', { exact: true }).click()
        await p.getByRole('listbox').getByRole('option', { name: String(anio) }).click()
      }
      await p.getByRole('button', { name: 'Revisar y cerrar' }).first().click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Todavía no se puede cerrar').waitFor()
      await hoja.getByText('Hay una venta del mes sin su factura.').waitFor()
      await hoja.getByRole('link', { name: 'Ver los documentos electrónicos pendientes' }).click()

      // Se pide a mano; como no se ha dicho a nombre de quién, espera ese dato.
      await lista.getByRole('button', { name: 'Pedir la factura' }).click()
      await visible(p, 'Pedido #3: factura pedida.')
      await lista.getByText('Elige a nombre de quién va la factura: el cliente o consumidor final.').waitFor()
      if (doc(3).estado !== 'falta_dato' || doc(3).fecha_venta !== dia(10) || control.instapos.size !== 2) throw new Error(JSON.stringify(doc(3)))
    })
    await contexto.close()
  }

  // En el celular, quien entrega pedidos (sin contabilidad) ve la factura y la puede reintentar.
  {
    const { contexto, p, db, control } = await nuevoContexto(navegador, movil)
    db.uvt[0].confirmado = true
    db.producto_impuestos.push(...[1, 2].map((impuesto_id) => ({ id: impuesto_id, producto_id: 1, canal: 'mayorista', impuesto_id, desde: '2026-01-01', aplica: false })))
    Object.assign(db.ajustes_facturacion[0], { activa: true, desde: haceDias(5), tope_pos_uvt: 5, plazo_credito_dias: 30, medio_pago_credito: 'Crédito', tipos_documento: { NIT: 'NIT', CC: 'CC' } })
    db.pedidos.push({ id: 1, cliente_id: 1, fecha_pedido: `${haceDias(1)}T15:00:00Z`, fecha_solicitada: null, estado: 'listo', notas: null, origen: 'interno', total: 150000, precio_pendiente: false, facturar_a: null })
    db.pedido_lineas.push({ id: 1, pedido_id: 1, presentacion_id: 1, cantidad: 30, precio_unitario: 5000, precio_manual: true, regla_precio_id: null, subtotal: 150000 })
    db.movimientos_inventario.push({ id: 1, fecha: haceDias(2), tipo: 'produccion', presentacion_id: 1, insumo_id: null, cantidad: 60, motivo: null, produccion_id: 1, pedido_id: null, client_uuid: null, creado_en: `${haceDias(2)}T12:00:00Z` })
    control.fallarFacturar = true
    const tarjeta = p.locator('[data-tarjeta="factura"]')
    await ingresar(p, 'ventas@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:fe-01 en el celular la operadora entrega a consumidor final con InstaPOS caído y, al volver, queda lista', async () => {
      await p.goto(`${BASE}/pedidos/1`)
      await p.getByRole('button', { name: 'Marcar como entregado' }).click()
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByLabel('Consumidor final').check()
      await p.waitForTimeout(200)
      await capturaLimpia(p, { path: `${CAPTURAS}/95-entregar-factura-movil.png` })
      await dialogo.getByRole('button', { name: 'Marcar como entregado' }).click()
      await visible(p, 'Pedido #1: entregado.')
      await tarjeta.getByText('POS electrónico en camino').waitFor()
      if (db.pedidos[0].estado !== 'entregado' || control.instapos.size !== 0) throw new Error('no entregó')
      // Nunca ve débitos ni créditos.
      for (const palabra of ['Débito', 'Crédito ', 'CUFE']) if (await p.getByText(palabra, { exact: true }).count()) throw new Error(`se ve «${palabra}»`)
      control.fallarFacturar = false
      await tarjeta.getByRole('button', { name: 'Volver a intentar' }).click()
      await tarjeta.getByText('POS electrónico listo · N.º POS-1').waitFor()
      if (control.instapos.size !== 1 || db.documentos_electronicos.length !== 1) throw new Error('hay más de un documento')
      await tarjeta.scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/96-pedido-pos-listo-movil.png`, fullPage: true })
    })
    await contexto.close()
  }

  // Fase 10a: exógena. La operadora dice, si quiere, a quién le pagó un gasto; la contabilidad revisa y descarga.
  {
    const { contexto, p, db } = await nuevoContexto(navegador, { ...escritorio, acceptDownloads: true })
    const fs = await import('node:fs/promises')
    const proveedor = (id, nombre, extra = {}) => db.terceros.push({ id, cliente_id: null, nombre, tipo_documento: null, numero_documento: null,
      digito_verificacion: null, direccion: null, municipio: null, telefono: null, correo: null, es_cliente: false, es_proveedor: true, es_socio: false,
      es_empleado: false, notas: null, activo: true, tipo_persona: null, regimen: null, declarante: null, responsable_iva: null, facturador_electronico: null,
      rut_path: null, rut_fecha: null, ...extra })
    proveedor(90, 'Refrigeración Andina', { tipo_documento: 'NIT', numero_documento: '900123456', digito_verificacion: 8 })
    proveedor(91, 'Plomería Ríos')
    const anio = Number(haceDias(0).slice(0, 4))
    const salir = async () => {
      await p.goto(`${BASE}/cuenta`)
      await p.getByRole('button', { name: /Cerrar sesión en este dispositivo/ }).click()
      await p.waitForURL(/\/ingresar/)
    }
    const gasto = async (valor, concepto, aQuien) => {
      await p.getByRole('button', { name: 'Gasto', exact: true }).click()
      await p.getByLabel('Valor', { exact: true }).fill(valor)
      await p.getByLabel('Concepto', { exact: true }).fill(concepto)
      await p.getByLabel('Categoría', { exact: true }).click()
      await p.getByRole('listbox').getByRole('option', { name: 'Servicios' }).click()
      await p.getByLabel('Método de pago').click()
      await p.getByRole('listbox').getByRole('option', { name: 'Transferencia' }).click()
      if (aQuien) {
        await p.getByLabel('¿A quién se le pagó? (opcional)').click()
        await p.getByPlaceholder('Buscar proveedor').fill(aQuien.slice(0, 5))
        await p.getByRole('option', { name: aQuien }).click()
      }
      await p.getByRole('button', { name: 'Revisar' }).click()
    }

    await ingresar(p, 'caja@monet.test')
    await p.getByRole('heading', { name: /Sofía/ }).waitFor({ timeout: 5000 })
    await verificar('ui:exo-01 en un gasto se puede decir a quién se le pagó, y es opcional', async () => {
      await p.goto(`${BASE}/finanzas`)
      await gasto('200000', 'Mantenimiento del congelador', 'Refrigeración Andina')
      const dialogo = p.getByRole('alertdialog')
      await dialogo.getByText('Se le pagó a').waitFor()
      await dialogo.getByText('Refrigeración Andina').waitFor()
      await dialogo.getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Gasto guardado: \$\s?200\.000 · Servicios\./)
      await gasto('50000', 'Arreglo de la chapa')
      if (await dialogo.getByText('Se le pagó a').count()) throw new Error('muestra a quién sin haberlo elegido')
      await dialogo.getByRole('button', { name: 'Guardar' }).click()
      await visible(p, /Gasto guardado: \$\s?50\.000 · Servicios\./)
      const [con, sin] = db.movimientos_financieros
      if (con?.tercero_id !== 90 || (sin?.tercero_id ?? null) !== null) throw new Error(JSON.stringify(db.movimientos_financieros))
      // En un ingreso no se pregunta.
      await p.getByRole('button', { name: 'Ingreso', exact: true }).click()
      await p.getByLabel('Valor', { exact: true }).waitFor()
      await noVisible(p, '¿A quién se le pagó? (opcional)')
      await p.keyboard.press('Escape')
    })
    await salir()

    await ingresar(p, 'admin@monet.test')
    await p.waitForURL(`${BASE}/`)
    await verificar('ui:exo-01 Libros › Exógena muestra el 1001 por tercero, lo sin identificar y el cruce', async () => {
      await p.goto(`${BASE}/contabilidad?vista=libros&libro=exogena`)
      await visible(p, 'Formato 1001 · Pagos o abonos en cuenta y retenciones practicadas')
      await visible(p, 'Por confirmar antes de presentar')
      const fila = p.getByRole('row', { name: /Refrigeración Andina/ })
      await fila.getByText('NIT 900123456-8').waitFor()
      await fila.getByText('5004').waitFor()
      await p.getByText('Cuadra', { exact: true }).waitFor()
      await p.getByText('Arreglo de la chapa').first().waitFor()
      await p.waitForTimeout(300)
      await capturaLimpia(p, { path: `${CAPTURAS}/97-exogena-escritorio.png`, fullPage: true })
    })
    await verificar('ui:exo-01 se descarga el formato y todos en un .zip', async () => {
      let [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar formato 1001' }).click()])
      const texto = (await fs.readFile(await d.path())).toString('utf8')
      if (d.suggestedFilename() !== `exogena-${anio}-formato-1001.csv` || !texto.startsWith('﻿Concepto;Tipo de documento;Número de identificación;DV;')) throw new Error(texto)
      if (!texto.includes('5004;NIT;900123456;8;;;;;Refrigeración Andina;') || !texto.includes(';200000;0;0;0;0')) throw new Error(texto)
      ;[d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Descargar todos' }).click()])
      if (d.suggestedFilename() !== `exogena-${anio}.zip`) throw new Error(d.suggestedFilename())
      const zip = await fs.readFile(await d.path())
      if (zip.subarray(0, 2).toString() !== 'PK' || !zip.includes(Buffer.from(`exogena-${anio}-formato-1010.csv`))) throw new Error('el zip no trae los ocho formatos')
    })
    await verificar('ui:exo-01 un gasto sin identificar se asigna sin tocar los libros', async () => {
      const comprobantes = db.comprobantes.length
      await p.getByLabel('¿A quién se le pagó «Arreglo de la chapa»?').click()
      await p.getByPlaceholder('Buscar proveedor').fill('Plomer')
      await p.getByRole('option', { name: 'Plomería Ríos' }).click()
      await p.getByRole('button', { name: 'Asignar', exact: true }).click()
      await visible(p, 'Asignado.')
      await p.getByRole('row', { name: /Plomería Ríos/ }).waitFor()
      await noVisible(p, 'Arreglo de la chapa')
      if (db.movimientos_financieros[1].tercero_id !== 91 || db.comprobantes.length !== comprobantes) throw new Error('no asignó o tocó los libros')
    })
    await verificar('ui:exo-01 la lista de terceros incompletos dice qué falta y abre el tercero', async () => {
      await p.getByText('Falta si es persona o empresa, la dirección, el código del municipio, el país · formatos 1001').waitFor()
      await p.getByText('Falta el documento, la dirección, el código del municipio, el país · formatos 1001').waitFor()
      await p.getByRole('button', { name: 'Completar datos' }).first().click()
      const hoja = p.getByRole('dialog')
      await hoja.getByText('Editar tercero').waitFor()
      await hoja.getByLabel('Código del país (opcional)').waitFor()
      await hoja.getByRole('button', { name: 'Cancelar' }).click()
    })
    await verificar('ui:exo-01 en Configuración › Exógena se anotan y confirman los códigos', async () => {
      await p.goto(`${BASE}/contabilidad?vista=configuracion&apartado=exogena`)
      await visible(p, 'Códigos de la DIAN')
      await p.getByLabel('NIT', { exact: true }).fill('31')
      await p.getByLabel('País (Colombia)').fill('169')
      await p.getByRole('button', { name: 'Confirmar códigos' }).click()
      await visible(p, 'Códigos confirmados.')
      const a = db.ajustes_exogena[0]
      if (!a.confirmado || a.tipos_documento.NIT !== '31' || a.pais_colombia !== '169') throw new Error(JSON.stringify(a))
      await p.getByRole('button', { name: /^Confirmar las \d+ cuentas$/ }).click()
      await visible(p, 'Cuentas confirmadas.')
      if (db.exogena_cuentas.some((c) => c.formato === '1001' && !c.confirmado)) throw new Error('quedaron cuentas del 1001 sin confirmar')
    })
    await contexto.close()
  }

  // =========================================================================
  // Fase 14: accesibilidad (axe) en las pantallas que más se usan, en celular
  // =========================================================================
  {
    const { contexto, p, db } = await nuevoContexto(navegador, movil)
    sembrarEvento(db)
    await p.goto(`${BASE}/ingresar`)
    await verificar('ui:a11y-01 Ingresar sin violaciones serias', () => revisarAxe(p, 'Ingresar'))
    await ingresar(p, 'admin@monet.test')
    await p.getByRole('heading', { name: /Dueña/ }).waitFor({ timeout: 5000 })
    const pantallas = [
      ['Inicio', '/', /Dueña/],
      ['Pedidos', '/pedidos', 'Pedidos'],
      ['Inventario', '/inventario', 'Inventario'],
      ['Compras', '/compras', 'Compras'],
      ['Finanzas', '/finanzas', 'Ingresos y gastos'],
      ['Feria', '/ferias/1', 'Feria del Llano'],
      ['Contabilidad', '/contabilidad', 'Contabilidad'],
      ['Contabilidad › Seguimiento', '/contabilidad?vista=seguimiento', 'Contabilidad'],
      ['Contabilidad › Configuración', '/contabilidad?vista=configuracion', 'Contabilidad'],
      ['Ajustes', '/ajustes', 'Ajustes'],
    ]
    for (const [nombre, ruta, titulo] of pantallas) {
      await verificar(`ui:a11y-01 ${nombre} sin violaciones serias`, async () => {
        await p.goto(`${BASE}${ruta}`)
        await p.getByRole('heading', { name: titulo, level: 1 }).first().waitFor({ timeout: 8000 })
        await revisarAxe(p, nombre)
      })
    }
    await verificar('ui:a11y-01 una hoja que sube desde abajo toma el foco y lo devuelve al cerrar', async () => {
      await p.goto(`${BASE}/inventario`)
      const boton = p.getByRole('button', { name: 'Registrar producción' }).first()
      await boton.click()
      const hoja = p.getByRole('dialog')
      await hoja.waitFor()
      await p.waitForTimeout(500)
      if (!(await hoja.evaluate((h) => h.contains(document.activeElement)))) throw new Error('el foco no entró a la hoja')
      await p.keyboard.press('Tab')
      if (!(await hoja.evaluate((h) => h.contains(document.activeElement)))) throw new Error('Tab salió de la hoja')
      await p.keyboard.press('Escape')
      await hoja.waitFor({ state: 'detached' })
      await p.waitForTimeout(300)
      if (!(await boton.evaluate((b) => b === document.activeElement))) throw new Error('el foco no volvió al botón')
    })
    await verificar('ui:a11y-01 los botones de la venta en feria miden al menos 44 px', async () => {
      await p.goto(`${BASE}/ferias/1`)
      await p.getByRole('button', { name: /Agregar Envuelto · Unidad/ }).click()
      for (const nombre of [/^Quitar uno de/, /^Agregar uno de/]) {
        const caja = await p.getByRole('button', { name: nombre }).first().boundingBox()
        if (!caja || caja.height < 44 || caja.width < 44) throw new Error(`${nombre}: ${JSON.stringify(caja)}`)
      }
      const pago = await p.getByRole('radiogroup', { name: 'Método de pago' }).getByRole('radio').first().boundingBox()
      if (!pago || pago.height < 44) throw new Error(`método de pago: ${JSON.stringify(pago)}`)
    })
    await contexto.close()
  }
  {
    const { contexto, p } = await nuevoContexto(navegador, movil)
    await ingresar(p, 'pargo@monet.test')
    for (const [nombre, ruta] of [['Portal', '/portal'], ['Portal › Precios', '/portal/precios']]) {
      await verificar(`ui:a11y-01 ${nombre} sin violaciones serias`, async () => {
        await p.goto(`${BASE}${ruta}`)
        await p.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 8000 })
        await revisarAxe(p, nombre)
      })
    }
    await contexto.close()
  }

} finally {
  await navegador.close()
  servidor.kill()
}

console.log(fallos ? `\n${fallos} prueba(s) fallaron` : '\nTodas las pruebas de interfaz pasaron')
process.exit(fallos ? 1 : 0)
