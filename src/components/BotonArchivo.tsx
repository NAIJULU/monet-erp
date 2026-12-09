import { Download, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { mensajeError } from '@/lib/errores'
import { enlaceComprobante } from '@/lib/queries/finanzas'

/**
 * Abre un archivo privado (la foto de un soporte) o lo descarga (el XML de una
 * factura) con un enlace temporal.
 */
export function BotonArchivo({
  ruta,
  bucket = 'comprobantes',
  etiqueta,
  descargarComo,
}: {
  ruta: string
  bucket?: 'comprobantes' | 'facturas'
  etiqueta: string
  /** Con nombre, el archivo se descarga en vez de abrirse en otra pestaña. */
  descargarComo?: string
}) {
  const [abriendo, setAbriendo] = useState(false)

  const abrir = async () => {
    // La pestaña se abre antes de pedir el enlace para que el navegador no la bloquee.
    const ventana = descargarComo ? null : window.open('', '_blank')
    setAbriendo(true)
    try {
      const url = await enlaceComprobante(ruta, bucket, descargarComo)
      if (descargarComo) {
        const a = document.createElement('a')
        a.href = url
        a.download = descargarComo
        a.click()
      } else if (ventana) ventana.location.href = url
      else window.location.href = url
    } catch (e) {
      ventana?.close()
      toast.error(`No se pudo abrir el archivo. ${mensajeError(e)}`)
    } finally {
      setAbriendo(false)
    }
  }

  const Icono = descargarComo ? Download : ExternalLink
  return (
    <Button type="button" variant="outline" className="self-start" onClick={abrir} disabled={abriendo}>
      <Icono data-icon="inline-start" />
      {abriendo ? 'Abriendo…' : etiqueta}
    </Button>
  )
}
