import { Pastillas } from '@/features/contabilidad/Pastillas'
import { textoBaseRetencion, textoRetencion, type ImpuestosCompra } from '@/lib/impuestos'

/**
 * La retención que hay que descontarle al proveedor, dicha como una
 * instrucción: cuánto descontar y cuánto pagarle. Y la pregunta de si se hizo.
 */
export function TarjetaRetencion({
  impuestos,
  total,
  descontada,
  alCambiar,
}: {
  impuestos: ImpuestosCompra
  total: number
  /** Nulo mientras no se responde. */
  descontada: boolean | null
  alCambiar: (descontada: boolean) => void
}) {
  if (impuestos.retencion <= 0) return null
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-primary/5 p-3" role="group" aria-label="Retención">
      <p className="font-semibold">{textoRetencion(impuestos.retencion, total)}</p>
      <p className="text-sm text-muted-foreground">
        {impuestos.retenciones.map(textoBaseRetencion).join(' · ')}. Lo que le descuentas no se pierde: la empresa lo paga después a la DIAN a nombre del
        proveedor.
      </p>
      <p className="text-sm font-medium">¿Le descontaste la retención?</p>
      <Pastillas
        etiqueta="¿Le descontaste la retención?"
        opciones={[
          ['si', 'Sí, se la desconté'],
          ['no', 'No, le pagué completo'],
        ]}
        valor={descontada === null ? '' : descontada ? 'si' : 'no'}
        alCambiar={(v) => alCambiar(v === 'si')}
      />
      {descontada === false && (
        <p className="text-sm text-muted-foreground">
          La compra se guarda igual y queda marcada: la retención se debe de todas formas y la asume la empresa.
        </p>
      )}
    </div>
  )
}
