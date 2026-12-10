import { FileText, ImagePlus, X } from 'lucide-react'
import { useId, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { TIPOS_COMPROBANTE, validarComprobante } from '@/lib/finanzas'
import { formatoNumero } from '@/lib/formato'

/** Foto o PDF del comprobante. En el celular ofrece la cámara o la galería. */
export function CampoComprobante({
  archivo,
  alCambiar,
  alError,
  etiqueta = 'Adjuntar comprobante',
}: {
  archivo: File | null
  alCambiar: (f: File | null) => void
  alError: (mensaje: string | null) => void
  etiqueta?: string
}) {
  const id = useId()
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-col gap-2">
      <input
        ref={ref}
        id={id}
        type="file"
        aria-label={etiqueta}
        tabIndex={-1}
        accept={TIPOS_COMPROBANTE.join(',')}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null
          e.target.value = ''
          if (!f) return
          const error = validarComprobante(f)
          alError(error)
          if (!error) alCambiar(f)
        }}
      />
      {archivo ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/40 px-3 py-2">
          <FileText className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{archivo.name}</p>
            <p className="text-muted-foreground">{formatoNumero(archivo.size / 1024, 0)} KB · se sube al guardar</p>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="Quitar archivo" onClick={() => alCambiar(null)}>
            <X />
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" className="justify-start" onClick={() => ref.current?.click()}>
          <ImagePlus data-icon="inline-start" />
          {etiqueta}
        </Button>
      )}
    </div>
  )
}
