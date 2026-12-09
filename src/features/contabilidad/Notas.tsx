import { Alert, AlertDescription } from '@/components/ui/alert'
import type { SeccionNotas } from '@/lib/estados'

/** La plantilla de notas a los estados financieros: políticas que la app aplica hoy. */
export function Notas({ secciones }: { secciones: SeccionNotas[] }) {
  return (
    <div className="flex flex-col gap-4">
      <Alert className="print:hidden">
        <AlertDescription>
          Es una plantilla armada con lo que la app aplica hoy. Descárgala y complétala con quien lleva la contabilidad antes de firmar.
        </AlertDescription>
      </Alert>
      {secciones.map((s) => (
        <section key={s.titulo} className="break-inside-avoid">
          <h3 className="font-heading text-base font-semibold">{s.titulo}</h3>
          {s.parrafos.map((p, n) => (
            <p key={n} className="mt-1.5 text-sm">
              {p}
            </p>
          ))}
        </section>
      ))}
    </div>
  )
}
