import { Copy, MessageCircle, Printer, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { enlaceWhatsApp } from '@/lib/compartir'

/** Compartir el resumen del pedido con el cliente (sin datos internos). */
export function Compartir({ texto, telefono }: { texto: string; telefono: string | null }) {
  const puedeCompartir = typeof navigator !== 'undefined' && 'share' in navigator

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto)
      toast.success('Resumen copiado. Pégalo donde quieras enviarlo.')
    } catch {
      toast.error('No se pudo copiar. Usa la opción de imprimir o WhatsApp.')
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline">
        <a href={enlaceWhatsApp(texto, telefono)} target="_blank" rel="noreferrer">
          <MessageCircle data-icon="inline-start" />
          WhatsApp
        </a>
      </Button>
      {puedeCompartir ? (
        <Button
          variant="outline"
          onClick={() => navigator.share({ text: texto }).catch(() => undefined)}
        >
          <Share2 data-icon="inline-start" />
          Compartir
        </Button>
      ) : null}
      <Button variant="outline" onClick={copiar}>
        <Copy data-icon="inline-start" />
        Copiar resumen
      </Button>
      <Button variant="outline" onClick={() => window.print()}>
        <Printer data-icon="inline-start" />
        Imprimir o PDF
      </Button>
    </div>
  )
}
