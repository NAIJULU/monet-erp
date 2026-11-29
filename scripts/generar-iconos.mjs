// Genera los íconos PNG de la PWA con la tipografía de marca (Fraunces).
// Uso: NODE_PATH=$(npm root -g) node scripts/generar-iconos.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

// Playwright viene preinstalado en el entorno (no es dependencia del proyecto).
const { chromium } = createRequire(import.meta.url)('playwright')

const fuente = readFileSync(
  new URL('../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2', import.meta.url),
).toString('base64')

const html = (tam, { completo }) => `<!doctype html><html><head><style>
@font-face { font-family: 'Fraunces'; src: url(data:font/woff2;base64,${fuente}) format('woff2'); font-weight: 100 900; }
html, body { margin: 0; width: ${tam}px; height: ${tam}px; }
body { display: grid; place-items: center; background: ${completo ? '#5a3a29' : '#fbf7f0'}; }
.c { width: ${completo ? tam : tam * 0.92}px; height: ${completo ? tam : tam * 0.92}px; border-radius: ${completo ? 0 : 50}%;
  background: #5a3a29; display: grid; place-items: center; position: relative; }
.c::after { content: ''; position: absolute; inset: ${tam * (completo ? 0.16 : 0.06)}px; border-radius: 50%;
  border: ${Math.max(1, tam * 0.008)}px solid rgba(241, 232, 218, .55); }
span { font-family: 'Fraunces'; font-weight: 420; color: #fbf7f0; font-size: ${tam * (completo ? 0.12 : 0.14)}px;
  letter-spacing: ${tam * 0.02}px; padding-left: ${tam * 0.02}px; }
</style></head><body><div class="c"><span>MONET</span></div></body></html>`

const navegador = await chromium.launch()
const pagina = await navegador.newPage()
const iconos = [
  ['public/pwa-192.png', 192, { completo: false }],
  ['public/pwa-512.png', 512, { completo: false }],
  ['public/pwa-maskable-512.png', 512, { completo: true }],
  ['public/apple-touch-icon.png', 180, { completo: true }],
]
for (const [ruta, tam, opciones] of iconos) {
  await pagina.setViewportSize({ width: tam, height: tam })
  await pagina.setContent(html(tam, opciones))
  await pagina.evaluate(() => document.fonts.ready)
  await pagina.screenshot({ path: ruta, omitBackground: false })
  console.log('✓', ruta)
}
await navegador.close()
