import { Ban, Factory, Lock, SearchX } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { DialogoAnular } from '@/features/compras/DialogoAnular'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { EstadoVacio } from '@/components/EstadoVacio'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoFechaHora } from '@/lib/formato'
import { alAnularProduccion, formatoCambio, formatoCantidad, MOTIVOS_ANULAR_PRODUCCION, type DetalleProduccion } from '@/lib/inventario'
import { editaContabilidad, esAdmin, tienePermiso } from '@/lib/permisos'
import { useAnularProduccion, useDetalleProduccion } from '@/lib/queries/inventario'
import { contar } from '@/lib/texto'
import type { ProduccionBase } from './FormularioProduccion'

/** Una producción ya registrada: qué sumó, qué gastó y, si quedó mal, cómo anularla y registrarla de nuevo. */
export function FichaProduccion({
  id,
  abierta,
  alCerrar,
  alRegistrarDeNuevo,
}: {
  id: number | null
  abierta: boolean
  alCerrar: () => void
  alRegistrarDeNuevo: (base: ProduccionBase) => void
}) {
  const { data: perfil } = usePerfil()
  const detalle = useDetalleProduccion(id)
  const anular = useAnularProduccion()
  const [anulando, setAnulando] = useState(false)
  const d = detalle.data
  const puedeAnular = editaContabilidad(perfil)

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={(v) => !v && alCerrar()}
        titulo={d ? `${d.producto} · ${formatoCantidad(d.cantidad, 'und')}` : 'Producción'}
        descripcion={d ? `Producción #${d.id} · ${formatoFecha(d.fecha, 'larga')}` : undefined}
      >
        {detalle.isPending ? (
          <ListaCargando filas={2} />
        ) : detalle.isError ? (
          <ErrorCarga error={detalle.error} alReintentar={() => detalle.refetch()} />
        ) : !d ? (
          <EstadoVacio icono={SearchX} titulo="Esta producción no existe" descripcion="Puede que sea de datos de ejemplo." />
        ) : (
          <div className="flex flex-col gap-4">
            {d.anulada_en && (
              <Alert variant="destructive">
                <Ban />
                <AlertDescription>
                  Anulada el {formatoFechaHora(d.anulada_en)}
                  {d.anulada_por ? ` por ${d.anulada_por}` : ''}. Motivo: {d.motivo_anulacion}.
                </AlertDescription>
              </Alert>
            )}
            <Movimientos d={d} />
            <p className="text-sm text-muted-foreground">
              Registrada el {formatoFechaHora(d.creado_en)}
              {d.creado_por ? ` por ${d.creado_por}` : ''}.
              {d.procesos_por !== 'no_aplica' &&
                ` La hechura y la envoltura ${d.procesos_por === 'propios' ? 'las hizo la dueña' : 'las hizo otra persona'}.`}
              {d.nota && <span className="mt-1 block">Nota: {d.nota}</span>}
            </p>

            {d.anulada_en ? (
              tienePermiso(perfil, 'produccion') && (
                <Button
                  onClick={() =>
                    alRegistrarDeNuevo({
                      clave: `p-${d.presentacion_id}`,
                      cantidad: d.cantidad,
                      procesos: d.procesos_por === 'no_aplica' ? null : d.procesos_por,
                      fecha: d.fecha,
                      nota: d.nota,
                    })
                  }
                >
                  <Factory data-icon="inline-start" />
                  Registrar la correcta
                </Button>
              )
            ) : d.mes_cerrado ? (
              <Alert>
                <Lock />
                <AlertDescription>
                  No se puede anular: ese mes ya está cerrado en contabilidad.{' '}
                  {esAdmin(perfil) ? (
                    <Link to="/contabilidad?vista=cierre" className="font-medium text-primary underline underline-offset-4">
                      Reabrir el mes
                    </Link>
                  ) : (
                    'La administración puede reabrirlo.'
                  )}
                </AlertDescription>
              </Alert>
            ) : puedeAnular ? (
              <div className="flex flex-col gap-2 border-t border-border pt-4">
                <Button
                  variant="destructive"
                  onClick={() => {
                    anular.reset()
                    setAnulando(true)
                  }}
                >
                  <Ban data-icon="inline-start" />
                  Anular producción
                </Button>
                <p className="text-center text-sm text-muted-foreground">¿Quedó mal? Anúlala y regístrala de nuevo.</p>
              </div>
            ) : (
              <p className="border-t border-border pt-4 text-sm text-muted-foreground">
                ¿Quedó mal? Pídele a la administración que la anule.
              </p>
            )}
          </div>
        )}
      </HojaFormulario>
      {d && (
        <DialogoAnular
          abierta={abierta && anulando}
          alCambiar={setAnulando}
          titulo="¿Anular esta producción?"
          motivos={MOTIVOS_ANULAR_PRODUCCION}
          pregunta="¿Qué quedó mal?"
          textoFalta="Elige qué quedó mal."
          textoConfirmar="Anular producción"
          pendiente={anular.isPending}
          error={anular.isError ? mensajeError(anular.error) : null}
          explicacion={<QuePasa d={d} />}
          alConfirmar={(motivo) =>
            anular.mutate(
              { id: d.id, motivo },
              {
                onSuccess: (r) => {
                  setAnulando(false)
                  toast.success(
                    `Producción anulada. Quedan ${formatoCantidad(r.existencia, 'und')} de ${d.producto}${
                      r.insumos ? ` y ${r.insumos === 1 ? 'volvió' : 'volvieron'} ${contar(r.insumos, 'insumo')}` : ''
                    }.`,
                  )
                },
              },
            )
          }
        />
      )}
    </>
  )
}

/** Lo que la producción movió (o, si se anuló, lo que había movido). */
function Movimientos({ d }: { d: DetalleProduccion }) {
  const anulada = Boolean(d.anulada_en)
  return (
    <div className="rounded-xl border border-border p-3 text-sm">
      <p className="mb-2 font-semibold">{anulada ? 'Lo que había registrado' : 'Lo que registró'}</p>
      <ul className="space-y-1">
        <li className="flex justify-between gap-3">
          <span>{d.producto}</span>
          <span className={anulada ? 'text-muted-foreground tabular-nums line-through' : 'font-semibold text-success tabular-nums'}>
            {formatoCambio(d.cantidad, 'und')}
          </span>
        </li>
        {d.insumos.map((i) => (
          <li key={i.insumo_id} className="flex justify-between gap-3">
            <span>{i.nombre}</span>
            <span className={anulada ? 'text-muted-foreground tabular-nums line-through' : 'tabular-nums'}>
              {formatoCambio(-i.cantidad, i.unidad)}
            </span>
          </li>
        ))}
      </ul>
      {d.insumos.length === 0 && <p className="mt-1 text-muted-foreground">No descontó ingredientes.</p>}
    </div>
  )
}

/** El resumen antes de confirmar: qué sale, qué vuelve y solo las advertencias que apliquen. */
function QuePasa({ d }: { d: DetalleProduccion }) {
  const { queda, faltaran, contados, revisarPago } = alAnularProduccion(d)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-foreground">
        {d.producto}: {formatoCantidad(d.existencia, 'und')} → <strong>{formatoCantidad(queda, 'und')}</strong>
      </p>
      <p>
        {d.insumos.length > 0
          ? `${d.insumos.length === 1 ? 'Vuelve' : 'Vuelven'} al inventario ${contar(d.insumos.length, 'insumo')}. `
          : 'No había descontado ingredientes. '}
        Después puedes registrar la correcta.
      </p>
      {faltaran > 0 && (
        <p>
          Ya {faltaran === 1 ? 'salió' : 'salieron'} {formatoCantidad(faltaran, 'und')} de esta producción: quedará en negativo hasta que
          registres la correcta.
        </p>
      )}
      {contados.length > 0 && (
        <p>
          Después de registrarla se contó {contados.join(', ')}. Si ese conteo ya corrigió el error, no la anules: se restaría dos veces.
        </p>
      )}
      {revisarPago && <p>Si ya pagaste la hechura o la envoltura, ese gasto sigue en Finanzas.</p>}
    </div>
  )
}
