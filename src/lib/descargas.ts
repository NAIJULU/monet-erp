/** Descarga un texto (CSV) como archivo desde el navegador. */
export function descargarCSV(nombre: string, contenido: string, tipo = 'text/csv') {
  const blob = new Blob([contenido], { type: `${tipo};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  a.click()
  URL.revokeObjectURL(url)
}
