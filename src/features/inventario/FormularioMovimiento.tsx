import { ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { mensajeError } from '@/lib/errores'
import { hoyBogota } from '@/lib/formato'
import { aUnidadBase, formatoCambio, formatoCantidad, unidadesCompatibles } from '@/lib/inventario'
import type { ItemInventario } from '@/lib/queries/inventario'
import { useRegistrarMovimiento } from '@/lib/queries/inventario'
import type { Unidad } from '@/lib/tipos'
import { NOMBRE_UNIDAD } from '@/lib/unidades'
import { SelectorItem } from './SelectorItem'

export type ModoMovimiento = 'entrada' | 'merma' | 'conteo'

const TITULO: Record<ModoMovimiento, string> = {
  entrada: 'Registrar entrada',
  merma: 'Registrar merma',
  conteo: 'Ajustar por conteo',
}
const AVISO: Record<ModoMovimiento, string> = { entrada: 'Entrada guardada', merma: 'Merma guardada', conteo: 'Ajuste guardado' }
const MOTIVOS_MERMA = ['Se derritió', 'Vencido', 'Dañado o roto', 'Degustación', 'Otro']
// Lo que se regala para probar no es una pérdida: no se pregunta si fue un accidente.
const SIN_CLASE = 'Degustación'
type ClaseMerma = 'normal' | 'accidente'
const CLASES_MERMA: { valor: ClaseMerma; nombre: string; ayuda: string }[] = [
  { valor: 'normal', nombre: 'Normal', ayuda: 'Lo que se pierde en el día a día.' },
  { valor: 'accidente', nombre: 'Accidente', ayuda: 'Algo fuera de lo común: se dañó el congelador, se cayó una caja.' },
]

export function FormularioMovimiento({
  abierta,
  alCambiar,
  modo,
  items,
  claveInicial,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  modo: ModoMovimiento
  items: { productos: ItemInventario[]; insumos: ItemInventario[] }
  claveInicial?: string
}) {
  const registrar = useRegistrarMovimiento()
  const [clave, setClave] = useState<string | null>(null)
  const [cantidad, setCantidad] = useState<number | null>(null)
  const [unidad, setUnidad] = useState<Unidad | null>(null)
  const [motivo, setMotivo] = useState('')
  const [tipoMerma, setTipoMerma] = useState<string | null>(null)
  const [clase, setClase] = useState<ClaseMerma | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [confirmando, setConfirmando] = useState(false)
  const [uuid, setUuid] = useState('')

  const item = [...items.productos, ...items.insumos].find((i) => i.clave === clave) ?? null

  useEffect(() => {
    if (!abierta) return
    setClave(claveInicial ?? null)
    setCantidad(null)
    setMotivo('')
    setTipoMerma(null)
    setClase(null)
    setFecha(hoyBogota())
    setErrores({})
    setUuid(crypto.randomUUID())
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  useEffect(() => setUnidad(item?.unidad ?? null), [item?.clave, item?.unidad])

  // Cantidad que cambia la existencia, en la unidad base.
  const enBase = item?.unidad && unidad && cantidad !== null ? aUnidadBase(cantidad, unidad, item.unidad) : null
  const cambio = enBase === null || !item ? null : modo === 'entrada' ? enBase : modo === 'merma' ? -enBase : enBase - item.existencia
  const motivoFinal =
    modo === 'merma'
      ? [tipoMerma === 'Otro' ? null : tipoMerma, motivo.trim() || null].filter(Boolean).join(': ')
      : modo === 'conteo'
        ? `Conteo físico${motivo.trim() ? `: ${motivo.trim()}` : ''}`
        : motivo.trim() || null
  const preguntaClase = modo === 'merma' && tipoMerma !== SIN_CLASE
  const claseFinal: ClaseMerma | null = modo !== 'merma' ? null : preguntaClase ? clase : 'normal'

  const revisar = (ev: React.FormEvent) => {
    ev.preventDefault()
    const e: Record<string, string> = {}
    if (!item) e.item = 'Elige qué vas a registrar.'
    if (cantidad === null || (modo !== 'conteo' && cantidad <= 0) || cantidad < 0) {
      e.cantidad = modo === 'conteo' ? 'Escribe cuánto contaste (puede ser 0).' : 'Escribe una cantidad mayor que cero.'
    }
    if (modo === 'merma' && !tipoMerma) e.motivo = 'Elige el motivo de la merma.'
    if (modo === 'merma' && tipoMerma === 'Otro' && !motivo.trim()) e.motivo = 'Describe el motivo.'
    if (preguntaClase && !clase) e.clase = 'Elige si fue normal o un accidente.'
    if (modo === 'conteo' && cambio === 0) e.cantidad = 'La cantidad contada es igual a la existencia: no hay nada que ajustar.'
    setErrores(e)
    if (Object.keys(e).length === 0) setConfirmando(true)
  }

  const guardar = () =>
    registrar.mutate(
      {
        tipo: modo === 'conteo' ? 'ajuste' : modo,
        item: item!,
        cantidad: cambio!,
        motivo: motivoFinal || null,
        claseMerma: claseFinal,
        fecha,
        clientUuid: uuid,
      },
      {
        onSuccess: () => {
          toast.success(`${AVISO[modo]}: ${item!.nombre} ${formatoCambio(cambio!, item!.unidad)}.`)
          setConfirmando(false)
          alCambiar(false)
        },
      },
    )

  return (
    <>
      <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={TITULO[modo]}>
        <form onSubmit={revisar} noValidate>
          <FieldGroup>
            <Field data-invalid={Boolean(errores.item)}>
              <FieldLabel htmlFor="mv-item">{modo === 'merma' ? '¿Qué se perdió?' : 'Producto o insumo'}</FieldLabel>
              <SelectorItem id="mv-item" items={items} valor={clave} alCambiar={setClave} invalido={Boolean(errores.item)} />
              {item && (
                <FieldDescription>
                  Existencia actual: <strong>{formatoCantidad(item.existencia, item.unidad)}</strong>
                </FieldDescription>
              )}
              {errores.item && <FieldError>{errores.item}</FieldError>}
            </Field>
            <div className="grid grid-cols-[1fr_9rem] gap-3">
              <Field data-invalid={Boolean(errores.cantidad)}>
                <FieldLabel htmlFor="mv-cantidad">
                  {modo === 'conteo' ? 'Cantidad contada' : modo === 'merma' ? 'Cantidad perdida' : 'Cantidad que entra'}
                </FieldLabel>
                <CampoCantidad id="mv-cantidad" valor={cantidad} alCambiar={setCantidad} />
              </Field>
              <Field>
                <FieldLabel htmlFor="mv-unidad">Unidad</FieldLabel>
                <Select value={unidad ?? undefined} onValueChange={(v) => setUnidad(v as Unidad)} disabled={!item?.unidad}>
                  <SelectTrigger id="mv-unidad" className="w-full">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {(item?.unidad ? unidadesCompatibles(item.unidad) : []).map((u) => (
                      <SelectItem key={u} value={u}>
                        {NOMBRE_UNIDAD[u]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            {errores.cantidad && <FieldError className="-mt-4">{errores.cantidad}</FieldError>}
            {item && cambio !== null && (
              <p className="-mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-secondary/60 px-3 py-2 text-sm" aria-live="polite">
                Existencia: {formatoCantidad(item.existencia, item.unidad)}
                <ArrowRight className="size-4" aria-hidden="true" />
                <strong>{formatoCantidad(item.existencia + cambio, item.unidad)}</strong>
                <span className="text-muted-foreground">({formatoCambio(cambio, item.unidad)})</span>
              </p>
            )}
            {modo === 'merma' && (
              <Field data-invalid={Boolean(errores.motivo)}>
                <FieldLabel>Motivo</FieldLabel>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Motivo de la merma">
                  {MOTIVOS_MERMA.map((m) => (
                    <Button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={tipoMerma === m}
                      variant={tipoMerma === m ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setTipoMerma(m)}
                    >
                      {m}
                    </Button>
                  ))}
                </div>
                {errores.motivo && <FieldError>{errores.motivo}</FieldError>}
              </Field>
            )}
            {preguntaClase && (
              <Field data-invalid={Boolean(errores.clase)}>
                <FieldLabel>¿Fue algo normal o un accidente?</FieldLabel>
                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="¿Fue algo normal o un accidente?">
                  {CLASES_MERMA.map((c) => (
                    <Button
                      key={c.valor}
                      type="button"
                      role="radio"
                      aria-checked={clase === c.valor}
                      variant={clase === c.valor ? 'default' : 'outline'}
                      className="h-auto flex-col items-start justify-start gap-0.5 py-2 text-left whitespace-normal"
                      onClick={() => setClase(c.valor)}
                    >
                      <span className="font-medium">{c.nombre}</span>
                      <span className="text-xs font-normal opacity-80">{c.ayuda}</span>
                    </Button>
                  ))}
                </div>
                {errores.clase && <FieldError>{errores.clase}</FieldError>}
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="mv-motivo">
                {modo === 'entrada' ? 'Detalle (opcional)' : modo === 'merma' ? 'Detalle' : 'Comentario (opcional)'}
              </FieldLabel>
              <Textarea
                id="mv-motivo"
                rows={2}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder={modo === 'entrada' ? 'Regalo, muestra, corrección…' : undefined}
              />
              {modo === 'entrada' && (
                <FieldDescription>
                  Solo para lo que no se compró o para corregir. Lo comprado se registra en Compras: así queda el proveedor, el pago y
                  el costo.
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="mv-fecha">Fecha</FieldLabel>
              <Input id="mv-fecha" type="date" max={hoyBogota()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
                Cancelar
              </Button>
              <Button type="submit">Revisar</Button>
            </div>
          </FieldGroup>
        </form>
      </HojaFormulario>
      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={setConfirmando}
        titulo={TITULO[modo]}
        textoConfirmar="Guardar"
        peligrosa={modo === 'merma'}
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          item && cambio !== null ? (
            <div className="flex flex-col gap-2">
              <p className="text-foreground">
                {modo === 'entrada' ? 'Entran' : modo === 'merma' ? 'Se pierden' : 'Se ajustan'}{' '}
                <strong>{formatoCambio(cambio, item.unidad)}</strong> de <strong>{item.nombre}</strong>.
              </p>
              <p>
                Existencia: {formatoCantidad(item.existencia, item.unidad)} → <strong>{formatoCantidad(item.existencia + cambio, item.unidad)}</strong>
              </p>
              {motivoFinal && <p>Motivo: {motivoFinal}</p>}
              {preguntaClase && clase && <p>{clase === 'accidente' ? 'Fue un accidente.' : 'Fue algo normal.'}</p>}
              {item.existencia + cambio < 0 && (
                <p className="text-destructive">La existencia quedará negativa. Revisa si falta registrar producción o entradas.</p>
              )}
            </div>
          ) : null
        }
      />
    </>
  )
}
