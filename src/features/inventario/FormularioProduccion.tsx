import { CircleCheck, CircleMinus, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, hoyBogota } from '@/lib/formato'
import { formatoCantidad, resumirPlan, TEXTO_OMISION } from '@/lib/inventario'
import type { ItemInventario } from '@/lib/queries/inventario'
import { useAjustesNegocio } from '@/lib/queries/ajustes'
import { useRegistrarProduccion, useVistaPreviaProduccion } from '@/lib/queries/inventario'
import { tienePermiso } from '@/lib/permisos'
import { textoONulo } from '@/lib/texto'
import { cn } from '@/lib/utils'
import { SelectorItem } from './SelectorItem'

type ProcesosPor = 'propios' | 'delegados'

/** Lo que decía la producción que se anuló, para corregir solo lo que estaba mal. */
export interface ProduccionBase {
  clave: string
  cantidad: number
  procesos: ProcesosPor | null
  fecha: string
  nota: string | null
}

export function FormularioProduccion({
  abierta,
  alCambiar,
  productos,
  claveInicial,
  base,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  productos: ItemInventario[]
  claveInicial?: string
  base?: ProduccionBase
}) {
  const registrar = useRegistrarProduccion()
  const navigate = useNavigate()
  const { data: perfil } = usePerfil()
  const categoriaProcesos = useAjustesNegocio().data?.categoria_procesos_id ?? null
  const puedeFinanzas = tienePermiso(perfil, 'finanzas')
  const [clave, setClave] = useState<string | null>(null)
  const [cantidad, setCantidad] = useState<number | null>(null)
  const [procesos, setProcesos] = useState<ProcesosPor | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [nota, setNota] = useState('')
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [confirmando, setConfirmando] = useState(false)
  const [uuid, setUuid] = useState('')

  useEffect(() => {
    if (!abierta) return
    setClave(base?.clave ?? (claveInicial?.startsWith('p-') ? claveInicial : null))
    setCantidad(base?.cantidad ?? null)
    setProcesos(base?.procesos ?? null)
    setFecha(base?.fecha ?? hoyBogota())
    setNota(base?.nota ?? '')
    setErrores({})
    setUuid(crypto.randomUUID())
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const producto = productos.find((p) => p.clave === clave) ?? null
  const plan = useVistaPreviaProduccion(producto?.id ?? null, cantidad && cantidad > 0 ? cantidad : null)
  const resumen = plan.data ? resumirPlan(plan.data) : null

  const revisar = (ev: React.FormEvent) => {
    ev.preventDefault()
    const e: Record<string, string> = {}
    if (!producto) e.producto = 'Elige el producto.'
    if (!cantidad || cantidad <= 0) e.cantidad = 'Escribe cuántas unidades salieron.'
    if (resumen?.hayDelegables && !procesos) e.procesos = 'Indica quién hizo los procesos.'
    if (!fecha) e.fecha = 'Elige la fecha.'
    if (plan.isError) e.plan = 'No se pudo calcular qué se descuenta. Reintenta.'
    setErrores(e)
    if (Object.keys(e).length === 0) setConfirmando(true)
  }

  const guardar = () =>
    registrar.mutate(
      {
        presentacionId: producto!.id,
        cantidad: cantidad!,
        procesosPor: resumen?.hayDelegables ? procesos! : 'no_aplica',
        fecha,
        nota: textoONulo(nota),
        clientUuid: uuid,
      },
      {
        onSuccess: (r) => {
          toast.success(
            r.repetido
              ? 'Esta producción ya estaba registrada; no se duplicó.'
              : `Producción registrada: +${cantidad} ${producto!.nombre}. Se descontaron ${r.descontados} insumos${r.omitidos ? `; ${r.omitidos} no (faltan datos)` : ''}.`,
          )
          if (procesos === 'delegados' && !r.repetido) {
            const q = new URLSearchParams({
              registrar: 'gasto',
              ...(categoriaProcesos ? { categoria_id: String(categoriaProcesos) } : {}),
              concepto: `Hechura y envoltura · producción #${r.produccion_id} (${cantidad} ${producto!.nombre})`,
            })
            toast.info('Los procesos se hicieron por fuera: registra su pago.', {
              duration: 15000,
              action: puedeFinanzas ? { label: 'Registrar pago', onClick: () => navigate(`/finanzas?${q}`) } : undefined,
            })
          }
          setConfirmando(false)
          alCambiar(false)
        },
      },
    )

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo="Registrar producción"
        descripcion={base ? 'Trae los datos de la que anulaste. Cambia lo que estaba mal.' : undefined}
      >
        <form onSubmit={revisar} noValidate>
          <FieldGroup>
            <Field data-invalid={Boolean(errores.producto)}>
              <FieldLabel htmlFor="pr-producto">Producto</FieldLabel>
              <SelectorItem id="pr-producto" items={{ productos, insumos: [] }} soloProductos valor={clave} alCambiar={setClave} />
              {errores.producto && <FieldError>{errores.producto}</FieldError>}
            </Field>
            <Field data-invalid={Boolean(errores.cantidad)}>
              <FieldLabel htmlFor="pr-cantidad">Unidades producidas</FieldLabel>
              <CampoCantidad id="pr-cantidad" decimales={0} valor={cantidad} alCambiar={setCantidad} sufijo="und" />
              {errores.cantidad && <FieldError>{errores.cantidad}</FieldError>}
            </Field>

            {producto && cantidad && cantidad > 0 ? (
              <div className="rounded-xl border border-border p-3" aria-live="polite">
                <p className="mb-2 text-sm font-semibold">Qué pasa con el inventario</p>
                {plan.isPending ? (
                  <Skeleton className="h-16 w-full" />
                ) : plan.isError ? (
                  <p className="text-sm text-destructive">{mensajeError(plan.error)}</p>
                ) : resumen ? (
                  <div className="flex flex-col gap-3 text-sm">
                    <p className="flex items-center gap-2">
                      <CircleCheck className="size-4 text-success" aria-hidden="true" />
                      Suma <strong>{cantidad}</strong> unidades de {producto.nombre}.
                    </p>
                    {resumen.sinRendimiento ? (
                      <Alert className="border-warning/30 bg-warning-soft/50">
                        <TriangleAlert className="text-warning" />
                        <AlertDescription>
                          La receta no tiene rendimiento por tanda: <strong>no se descuenta ningún ingrediente</strong>. La
                          administración puede configurarlo en Productos y recetas.
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <>
                        {resumen.descontables.length > 0 && (
                          <div>
                            <p className="mb-1 font-medium">Se descuenta:</p>
                            <ul className="space-y-0.5">
                              {resumen.descontables.map((l) => (
                                <li key={l.insumo_id} className="flex justify-between gap-2">
                                  <span>{l.insumo}</span>
                                  <span className="tabular-nums">−{formatoCantidad(l.cantidad, l.unidad)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {resumen.omitidos.length > 0 && (
                          <div>
                            <p className="mb-1 font-medium">No se descuenta (faltan datos):</p>
                            <ul className="space-y-0.5 text-muted-foreground">
                              {resumen.omitidos.map((l) => (
                                <li key={l.insumo_id} className="flex items-start gap-1.5">
                                  <CircleMinus className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    {l.insumo}: {TEXTO_OMISION[l.motivo!]}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {resumen?.hayDelegables && (
              <Field data-invalid={Boolean(errores.procesos)}>
                <FieldLabel>¿Quién hizo la hechura y la envoltura?</FieldLabel>
                <div role="radiogroup" aria-label="Quién hizo los procesos" className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ['propios', 'La dueña', 'No se pagan.'],
                      ['delegados', 'Otra persona', 'Se pagan: regístralo en gastos.'],
                    ] as const
                  ).map(([valor, titulo, detalle]) => (
                    <button
                      key={valor}
                      type="button"
                      role="radio"
                      aria-checked={procesos === valor}
                      onClick={() => setProcesos(valor)}
                      className={cn(
                        'flex min-h-12 flex-col items-start rounded-xl border p-3 text-left',
                        procesos === valor ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-border hover:bg-muted',
                      )}
                    >
                      <span className="font-medium">{titulo}</span>
                      <span className="text-sm text-muted-foreground">{detalle}</span>
                    </button>
                  ))}
                </div>
                {errores.procesos && <FieldError>{errores.procesos}</FieldError>}
              </Field>
            )}

            <Field data-invalid={Boolean(errores.fecha)}>
              <FieldLabel htmlFor="pr-fecha">Fecha</FieldLabel>
              <Input id="pr-fecha" type="date" max={hoyBogota()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
              {base && <FieldDescription>La que anulaste tenía el {formatoFecha(base.fecha)}.</FieldDescription>}
              {errores.fecha && <FieldError>{errores.fecha}</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="pr-nota">Nota (opcional)</FieldLabel>
              <Textarea id="pr-nota" rows={2} value={nota} onChange={(e) => setNota(e.target.value)} />
            </Field>
            {errores.plan && <FieldError>{errores.plan}</FieldError>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={plan.isFetching}>
                Revisar
              </Button>
            </div>
          </FieldGroup>
        </form>
      </HojaFormulario>
      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={setConfirmando}
        titulo="¿Registrar esta producción?"
        textoConfirmar="Registrar producción"
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          producto && resumen ? (
            <div className="flex flex-col gap-2">
              <p className="text-foreground">
                <strong>+{cantidad}</strong> {producto.nombre}: existencia {formatoCantidad(producto.existencia, 'und')} →{' '}
                <strong>{formatoCantidad(producto.existencia + (cantidad ?? 0), 'und')}</strong>
              </p>
              <p>
                Se descuentan {resumen.descontables.length} insumos
                {resumen.omitidos.length > 0 && `; ${resumen.omitidos.length} no, por falta de datos en la receta`}.
              </p>
              {procesos && <p>Procesos: {procesos === 'propios' ? 'los hizo la dueña' : 'los hizo otra persona'}.</p>}
            </div>
          ) : null
        }
      />
    </>
  )
}
