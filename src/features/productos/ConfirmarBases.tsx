import { Lightbulb } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { cn } from '@/lib/utils'
import type { CostoReceta } from '@/lib/costos'
import { mensajeError } from '@/lib/errores'
import { formatoCosto, formatoNumero } from '@/lib/formato'
import { AHORRO_ESTIMADO_DUENA } from '@/lib/negocio'
import { useConfirmarBase } from '@/lib/queries/catalogo'
import type { Receta } from '@/lib/tipos'

/** Confirma en bloque si los valores anotados son por helado o por tanda. */
export function ConfirmarBases({
  abierta,
  alCambiar,
  receta,
  costo,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  receta: Receta
  costo: CostoReceta
}) {
  const [base, setBase] = useState<'por_helado' | 'por_lote'>('por_helado')
  const confirmar = useConfirmarBase()
  const pendientes = receta.lineas.filter((l) => l.base_valor === 'pendiente' && l.valor_registrado !== null)
  const aproximados = pendientes.filter((l) => l.estado_dato === 'aproximado').length
  const delegables = pendientes.filter((l) => l.delegable).reduce((s, l) => s + (l.valor_registrado ?? 0), 0)
  const sinRendimiento = receta.rendimiento_cantidad === null

  return (
    <ConfirmarAccion
      abierta={abierta}
      alCambiar={(v) => {
        alCambiar(v)
        if (!v) confirmar.reset()
      }}
      titulo="¿Qué representan los valores anotados?"
      textoConfirmar={`Confirmar ${pendientes.length} valores`}
      pendiente={confirmar.isPending}
      error={confirmar.isError ? mensajeError(confirmar.error) : null}
      alConfirmar={() =>
        confirmar.mutate(
          { recetaId: receta.id, base },
          {
            onSuccess: (n) => {
              toast.success(`${n} valores confirmados como ${base === 'por_helado' ? 'por helado' : 'por tanda'}.`)
              alCambiar(false)
            },
          },
        )
      }
      descripcion={
        <div className="flex flex-col gap-3">
          <p>
            Hay {pendientes.length} valores sin saber si corresponden a <strong>un helado</strong> o a{' '}
            <strong>una tanda completa</strong>. Elige la opción correcta para todos; si son mixtos, cancela y edita cada
            línea.
          </p>
          <div role="radiogroup" aria-label="Base de los valores" className="flex flex-col gap-2">
            <Opcion
              activa={base === 'por_helado'}
              alElegir={() => setBase('por_helado')}
              titulo="Son por helado"
              detalle={
                costo.hipotesisPorHelado !== null
                  ? `El costo quedaría en ${formatoCosto(costo.hipotesisPorHelado)} por unidad (si los demás datos no cambian).`
                  : 'Cada valor es lo que cuesta ese insumo en un helado.'
              }
            />
            <Opcion
              activa={base === 'por_lote'}
              deshabilitada={sinRendimiento}
              alElegir={() => setBase('por_lote')}
              titulo="Son por tanda"
              detalle={
                sinRendimiento
                  ? 'Primero define cuántas unidades rinde una tanda.'
                  : `Cada valor se dividirá entre ${formatoNumero(receta.rendimiento_cantidad, 3)} unidades.`
              }
            />
          </div>
          {delegables === AHORRO_ESTIMADO_DUENA && (
            <p className="flex gap-2 rounded-lg bg-info-soft p-3 text-info">
              <Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Pista: los procesos delegables suman {formatoCosto(delegables)}, lo mismo que la dueña estima ahorrar{' '}
                <em>por helado</em> cuando los hace ella. Eso sugiere que los valores son por helado.
              </span>
            </p>
          )}
          {aproximados > 0 && (
            <p>Los {aproximados} valores marcados como aproximados seguirán siendo aproximados.</p>
          )}
        </div>
      }
    />
  )
}

function Opcion({
  activa,
  deshabilitada,
  alElegir,
  titulo,
  detalle,
}: {
  activa: boolean
  deshabilitada?: boolean
  alElegir: () => void
  titulo: string
  detalle: string
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={activa}
      disabled={deshabilitada}
      onClick={alElegir}
      className={cn(
        'flex min-h-12 flex-col items-start rounded-xl border p-3 text-left transition-colors disabled:opacity-50',
        activa ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-border hover:bg-muted',
      )}
    >
      <span className="font-medium text-foreground">{titulo}</span>
      <span className="text-sm">{detalle}</span>
    </button>
  )
}
