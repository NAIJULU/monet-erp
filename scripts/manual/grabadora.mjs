// Grabadora de videos para el manual: abre la app compilada (dist-prueba) con
// el Supabase simulado, dibuja un cursor y rótulos encima de la página y graba
// la pantalla con el screencast de Chromium (cuadros JPEG de alta calidad que
// luego se unen con ffmpeg). También anota capítulos con su segundo exacto.
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { CLAVE, simularSupabase } from '../supabase-simulado.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')

export const PUERTO = 4181
export const BASE = `http://localhost:${PUERTO}`

export const MOVIL = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  locale: 'es-CO',
  timezoneId: 'America/Bogota',
  serviceWorkers: 'block',
}
export const ESCRITORIO = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1.5,
  locale: 'es-CO',
  timezoneId: 'America/Bogota',
  serviceWorkers: 'block',
}

// Capa visual: cursor, onda al tocar y rótulo con el paso actual.
const CAPA = () => {
  const montar = () => {
    if (document.getElementById('__guia')) return
    const estilo = document.createElement('style')
    estilo.textContent = `
      #__guia-cursor{position:fixed;left:0;top:0;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;
        background:rgba(200,132,58,.35);border:2px solid rgba(200,132,58,.95);box-shadow:0 0 0 3px rgba(255,255,255,.7);
        z-index:2147483647;pointer-events:none;transition:transform .55s cubic-bezier(.4,0,.2,1),opacity .3s;opacity:0}
      #__guia-cursor.toque::after{content:"";position:absolute;inset:-12px;border-radius:50%;border:3px solid rgba(200,132,58,.9);
        animation:__onda .5s ease-out forwards}
      @keyframes __onda{from{transform:scale(.4);opacity:1}to{transform:scale(1.4);opacity:0}}
      #__guia-rotulo{position:fixed;left:50%;width:max-content;bottom:var(--guia-abajo,96px);transform:translateX(-50%);max-width:min(92vw,720px);
        background:rgba(31,77,43,.94);color:#fff;font:600 15px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;
        padding:10px 16px;border-radius:14px;box-shadow:0 6px 24px rgba(0,0,0,.25);z-index:2147483646;pointer-events:none;
        text-align:center;opacity:0;transition:opacity .25s}
      #__guia-rotulo.visible{opacity:1}
      #__guia-rotulo small{display:block;font-weight:500;font-size:12px;opacity:.85;margin-bottom:2px;letter-spacing:.02em;text-transform:uppercase}
      #__guia-demo{position:fixed;right:10px;top:var(--guia-arriba,62px);background:rgba(90,58,41,.88);color:#fff;
        font:600 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif;padding:5px 9px;border-radius:999px;z-index:2147483646;
        pointer-events:none;letter-spacing:.03em;z-index:2147483640}
      html.__sin-guia #__guia-cursor, html.__sin-guia #__guia-rotulo, html.__sin-guia #__guia-demo{display:none}
    `
    const raiz = document.createElement('div')
    raiz.id = '__guia'
    raiz.innerHTML = '<div id="__guia-cursor"></div><div id="__guia-rotulo" role="presentation"></div><div id="__guia-demo">DEMO · datos de ejemplo</div>'
    document.documentElement.append(estilo, raiz)
    const r = sessionStorage.getItem('__guia_rotulo')
    if (r) window.__guiaRotulo(JSON.parse(r))
    const c = sessionStorage.getItem('__guia_cursor')
    if (c) {
      const [x, y] = JSON.parse(c)
      const el = document.getElementById('__guia-cursor')
      el.style.transition = 'none'
      el.style.transform = `translate(${x}px,${y}px)`
      el.style.opacity = '1'
    }
  }
  window.__guiaRotulo = (d) => {
    const el = document.getElementById('__guia-rotulo')
    if (!el) return
    if (!d) {
      el.classList.remove('visible')
      sessionStorage.removeItem('__guia_rotulo')
      return
    }
    el.innerHTML = (d.paso ? `<small>${d.paso}</small>` : '') + d.texto
    el.classList.add('visible')
    sessionStorage.setItem('__guia_rotulo', JSON.stringify(d))
  }
  window.__guiaCursor = (x, y, toque) => {
    const el = document.getElementById('__guia-cursor')
    if (!el) return
    el.style.transition = ''
    el.style.opacity = '1'
    el.style.transform = `translate(${x}px,${y}px)`
    sessionStorage.setItem('__guia_cursor', JSON.stringify([x, y]))
    if (toque) {
      el.classList.remove('toque')
      void el.offsetWidth
      el.classList.add('toque')
    }
  }
  // Si hay una hoja o ventana abierta, el rótulo va al espacio libre (arriba o abajo).
  const ajustar = () => {
    const el = document.getElementById('__guia-rotulo')
    if (!el) return
    const abiertos = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=listbox],[role=menu]')]
      .map((d) => d.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
    if (!abiertos.length) {
      el.style.top = ''
      el.style.bottom = ''
      return
    }
    const arriba = Math.min(...abiertos.map((r) => r.top))
    const abajo = innerHeight - Math.max(...abiertos.map((r) => r.bottom))
    const alto = el.offsetHeight + 16
    if (abajo >= alto) {
      el.style.top = ''
      el.style.bottom = Math.max(8, (abajo - alto) / 2 + 8) + 'px'
    } else if (arriba >= alto) {
      el.style.bottom = 'auto'
      el.style.top = Math.max(8, (arriba - alto) / 2 + 8) + 'px'
    } else {
      el.style.bottom = 'auto'
      el.style.top = '8px'
    }
  }
  setInterval(ajustar, 120)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar)
  else montar()
}

let servidor
export async function iniciarServidor() {
  servidor = spawn('node_modules/.bin/vite', ['preview', '--port', String(PUERTO), '--strictPort', '--outDir', 'dist-prueba'], { stdio: 'pipe' })
  await new Promise((ok, mal) => {
    servidor.stdout.on('data', (d) => d.toString().includes(String(PUERTO)) && ok())
    servidor.on('exit', (c) => mal(new Error(`vite preview terminó (${c})`)))
    setTimeout(() => mal(new Error('vite preview no arrancó')), 20000)
  })
  // Chromium completo con idioma del sistema en español: así los campos de
  // fecha se ven como en un celular colombiano (dd/mm/aaaa).
  return chromium.launch({
    channel: 'chromium',
    args: ['--lang=es-CO'],
    env: { ...process.env, LANG: 'es_CO.UTF-8', LANGUAGE: 'es_CO:es' },
  })
}
export function detenerServidor() {
  servidor?.kill()
}

/**
 * Crea una sesión de grabación. `id` es el nombre del archivo final.
 * Devuelve la página y ayudas para narrar (rotulo, clic, escribir, capitulo…).
 */
export async function grabar(navegador, { id, dispositivo = MOVIL, salida, permisos = [], preparar }) {
  const contexto = await navegador.newContext({ ...dispositivo, permissions: permisos, acceptDownloads: true })
  const sim = await simularSupabase(contexto)
  if (preparar) await preparar(sim.db)
  await contexto.addInitScript(CAPA)
  const p = await contexto.newPage()
  const esMovil = Boolean(dispositivo.isMobile)
  if (!esMovil)
    await p.addInitScript(() => {
      document.documentElement.style.setProperty('--guia-abajo', '28px')
      document.documentElement.style.setProperty('--guia-arriba', '76px')
    })

  const dirCuadros = join(salida, `.cuadros-${id}`)
  rmSync(dirCuadros, { recursive: true, force: true })
  mkdirSync(dirCuadros, { recursive: true })
  const cuadros = [] // { archivo, t }
  const cdp = await contexto.newCDPSession(p)
  let n = 0
  let grabando = true
  cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
    if (grabando) {
      const archivo = join(dirCuadros, `${String(n++).padStart(6, '0')}.jpg`)
      writeFileSync(archivo, Buffer.from(data, 'base64'))
      cuadros.push({ archivo, t: Date.now() / 1000 })
    }
    try {
      await cdp.send('Page.screencastFrameAck', { sessionId })
    } catch {}
  })
  const vp = dispositivo.viewport
  const escala = dispositivo.deviceScaleFactor ?? 1
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 88,
    maxWidth: Math.round(vp.width * escala),
    maxHeight: Math.round(vp.height * escala),
    everyNthFrame: 1,
  })

  let inicio = null
  const capitulos = []
  const marcas = []
  const rotulos = []
  const ahora = () => (inicio === null ? 0 : Date.now() / 1000 - inicio)

  const h = {
    p,
    contexto,
    ...sim,
    esMovil,
    pausa: (ms) => p.waitForTimeout(ms),
    /** Empieza a contar el video desde aquí (todo lo anterior se recorta). */
    empezar() {
      inicio = Date.now() / 1000
    },
    capitulo(titulo) {
      capitulos.push({ t: Math.max(0, +ahora().toFixed(2)), titulo })
    },
    marca(clave) {
      marcas.push({ t: +ahora().toFixed(2), clave })
    },
    async rotulo(texto, paso) {
      if (texto && inicio !== null) rotulos.push({ t: +ahora().toFixed(2), texto, paso: paso ?? null })
      await p.evaluate((d) => window.__guiaRotulo?.(d), texto ? { texto, paso } : null)
    },
    async mover(loc) {
      await loc.scrollIntoViewIfNeeded()
      const caja = await loc.boundingBox()
      if (!caja) return
      const x = caja.x + caja.width / 2
      const y = caja.y + caja.height / 2
      await p.evaluate(([a, b]) => window.__guiaCursor?.(a, b, false), [x, y])
      await p.waitForTimeout(600)
    },
    async clic(loc, { espera = 700, forzar = false } = {}) {
      await loc.waitFor({ state: 'visible', timeout: 10000 })
      await h.mover(loc)
      const caja = await loc.boundingBox()
      if (caja) await p.evaluate(([a, b]) => window.__guiaCursor?.(a, b, true), [caja.x + caja.width / 2, caja.y + caja.height / 2])
      await p.waitForTimeout(250)
      await loc.click({ force: forzar })
      await p.waitForTimeout(espera)
    },
    async escribir(loc, texto, { espera = 450, retardo = 55 } = {}) {
      await loc.waitFor({ state: 'visible', timeout: 10000 })
      await h.mover(loc)
      await loc.click()
      await loc.fill('')
      await loc.pressSequentially(String(texto), { delay: retardo })
      await p.waitForTimeout(espera)
    },
    /** Cambia un campo de fecha (AAAA-MM-DD) dejándolo a la vista, lejos de la barra fija de abajo. */
    async fecha(loc, valor, { espera = 900 } = {}) {
      await loc.waitFor({ state: 'visible', timeout: 10000 })
      await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await p.waitForTimeout(300)
      await h.mover(loc)
      const caja = await loc.boundingBox()
      if (caja) await p.evaluate(([a, b]) => window.__guiaCursor?.(a, b, true), [caja.x + caja.width / 2, caja.y + caja.height / 2])
      await p.waitForTimeout(250)
      await loc.fill(valor)
      await p.waitForTimeout(espera)
    },
    async elegir(loc, opcion) {
      await h.clic(loc, { espera: 450 })
      const nombre = opcion instanceof RegExp ? { name: opcion } : { name: opcion, exact: true }
      await h.clic(p.getByRole('listbox').getByRole('option', nombre).first(), { espera: 500 })
    },
    async ver(texto, opciones = {}) {
      await p.getByText(texto, opciones).first().waitFor({ timeout: 10000 })
    },
    async captura(ruta, { completa = false, sinGuia = true } = {}) {
      if (sinGuia) await p.evaluate(() => document.documentElement.classList.add('__sin-guia'))
      await p.waitForTimeout(150)
      await p.screenshot({ path: ruta, fullPage: completa })
      if (sinGuia) await p.evaluate(() => document.documentElement.classList.remove('__sin-guia'))
    },
    async ingresar(correo) {
      await p.goto(`${BASE}/ingresar`)
      await p.getByLabel('Correo').fill(correo)
      await p.getByLabel('Contraseña', { exact: true }).fill(CLAVE)
      await p.getByRole('button', { name: 'Ingresar' }).click()
      await p.waitForURL((u) => !u.pathname.startsWith('/ingresar'), { timeout: 10000 })
      await p.waitForTimeout(800)
    },
    /** Termina la grabación y arma el MP4 + póster + datos de capítulos. */
    async terminar() {
      await p.waitForTimeout(600)
      grabando = false
      try {
        await cdp.send('Page.stopScreencast')
      } catch {}
      const fin = Date.now() / 1000
      await contexto.close()
      return armarVideo({ id, salida, cuadros, inicio, fin, capitulos, marcas, rotulos, dispositivo })
    },
  }
  return h
}

function armarVideo({ id, salida, cuadros, inicio, fin, capitulos, marcas, rotulos, dispositivo }) {
  if (!cuadros.length) throw new Error(`${id}: no hubo cuadros`)
  // Si un cuadro llegó antes del inicio, el último anterior abre el video.
  let desde = cuadros.findLastIndex((c) => c.t <= inicio)
  if (desde < 0) desde = 0
  const usados = cuadros.slice(desde)
  const lineas = ['ffconcat version 1.0']
  usados.forEach((c, i) => {
    const t0 = Math.max(c.t, inicio)
    const t1 = i + 1 < usados.length ? usados[i + 1].t : fin
    const dur = Math.max(0.001, t1 - t0)
    lineas.push(`file '${c.archivo}'`, `duration ${dur.toFixed(3)}`)
  })
  lineas.push(`file '${usados.at(-1).archivo}'`)
  const lista = join(salida, `.cuadros-${id}.txt`)
  writeFileSync(lista, lineas.join('\n'))
  const mp4 = join(salida, `${id}.mp4`)
  const ancho = Math.round(dispositivo.viewport.width * (dispositivo.deviceScaleFactor ?? 1))
  const alto = Math.round(dispositivo.viewport.height * (dispositivo.deviceScaleFactor ?? 1))
  // Escala de salida: celular 720 px de ancho; escritorio 1600 px.
  const anchoSalida = dispositivo.isMobile ? 720 : 1600
  const altoSalida = Math.round((alto * anchoSalida) / ancho / 2) * 2
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lista,
    '-vf', `scale=${anchoSalida}:${altoSalida}:flags=lanczos,fps=30,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-tune', 'stillimage', '-movflags', '+faststart', '-an', mp4,
  ])
  const duracion = +(fin - inicio).toFixed(2)
  // Póster: el cuadro del primer capítulo + 1 s.
  const poster = join(salida, `${id}.jpg`)
  const tPoster = Math.min(duracion - 0.2, (capitulos[0]?.t ?? 0) + 1.2)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(Math.max(0, tPoster)), '-i', mp4, '-frames:v', '1', '-q:v', '4', poster])
  rmSync(join(salida, `.cuadros-${id}`), { recursive: true, force: true })
  rmSync(lista, { force: true })
  const datos = { id, duracion, ancho: anchoSalida, alto: altoSalida, capitulos, marcas, rotulos }
  writeFileSync(join(salida, `${id}.json`), JSON.stringify(datos, null, 2))
  console.log(`video ${id}: ${duracion}s, ${capitulos.length} capítulos`)
  return datos
}
