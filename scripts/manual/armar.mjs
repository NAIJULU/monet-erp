// Termina el manual (public/manual/index.html) después de grabar:
// 1. Convierte las capturas PNG de media/img a WebP (pesan mucho menos).
// 2. Ajusta en el HTML la ruta y el tamaño (width/height) de cada imagen.
// 3. Inserta los datos de los videos (duración, capítulos, marcas de preguntas
//    y texto de los rótulos) que deja grabar.mjs en media/*.json.
// Uso: node scripts/manual/armar.mjs   (necesita ffmpeg y ffprobe)
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'

const DIR = 'public/manual'
const IMG = `${DIR}/media/img`

for (const png of readdirSync(IMG).filter((n) => n.endsWith('.png'))) {
  const webp = png.replace(/\.png$/, '.webp')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${IMG}/${png}`, '-c:v', 'libwebp', '-quality', '82', '-compression_level', '6', `${IMG}/${webp}`])
  rmSync(`${IMG}/${png}`)
}

const medidas = (archivo) => {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', archivo])
    .toString().trim().split(',').map(Number)
  return { w, h }
}

let html = readFileSync(`${DIR}/index.html`, 'utf8')
html = html.replace(/<img src="media\/img\/([\w-]+)\.(?:png|webp)" width="\d+" height="\d+"/g, (_, nombre) => {
  const archivo = `${IMG}/${nombre}.webp`
  if (!existsSync(archivo)) throw new Error(`Falta la imagen ${archivo}`)
  const { w, h } = medidas(archivo)
  // Capturas de celular a 2x (780 px) y de computador a 1,5x (1920 px).
  const escala = w <= 800 ? 2 : 1.5
  return `<img src="media/img/${nombre}.webp" width="${Math.round(w / escala)}" height="${Math.round(h / escala)}"`
})
html = html.replace(/href="media\/img\/([\w-]+)\.png"/g, 'href="media/img/$1.webp"')

const datos = {}
for (const f of readdirSync(`${DIR}/media`).filter((n) => n.endsWith('.json')).sort()) {
  const d = JSON.parse(readFileSync(`${DIR}/media/${f}`, 'utf8'))
  datos[d.id] = { duracion: d.duracion, capitulos: d.capitulos, marcas: d.marcas, rotulos: d.rotulos ?? [] }
}
const json = JSON.stringify(datos).replace(/</g, '\\u003c')
const antes = html
html = html.replace(/(<script id="datos-videos" type="application\/json">)[\s\S]*?(<\/script>)/, (_, a, b) => `${a}${json}${b}`)
if (html === antes && !antes.includes(json)) throw new Error('No se encontró el bloque datos-videos')
writeFileSync(`${DIR}/index.html`, html)
console.log(`Listo: ${Object.keys(datos).length} videos y ${readdirSync(IMG).length} imágenes.`)
