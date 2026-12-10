import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Buscador } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { mensajeError } from '@/lib/errores'
import { hoyBogota } from '@/lib/formato'
import { aUnidadBase, formatoCambio, formatoCantidad, unidadesCompatibles } from '@/lib/inventario'
import { useRegistrarTomaFisica, type ItemInventario } from '@/lib/queries/inventario'
import { coincide } from '@/lib/texto'
import type { Unidad } from '@/lib/tipos'
import { NOMBRE_UNIDAD } from '@/lib/unidades'

interface Contado {
  cantidad: number | null
  unidad: Unidad | null
}

/** Lo contado de un ítem pasado a su unidad base; nulo si no se contó. */
function enBase(item: ItemInventario, c: Contado | undefined): number | null {
  if (!c || c.cantidad === null) return null
  if (!item.unidad || !c.unidad) return c.cantidad
  return aUnidadBase(c.cantidad, c.unidad, item.unidad)
}

/**
 * Conteo de todo el inventario de una vez: se escribe lo que hay de cada cosa y
 * solo las diferencias quedan como ajustes. Lo que se deja en blanco no se cuenta.
 */
export function ContarTodo({
  abierta,
  alCambiar,
  items,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  items: { productos: ItemInventario[]; insumos: ItemInventario[] }
}) {
  const registrar = useRegistrarTomaFisica()
  const [fecha, setFecha] = useState(hoyBogota())
  const [contados, setContados] = useState<Record<string, Contado>>({})
  const [busqueda, setBusqueda] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [uuid, setUuid] = useState('')

  useEffect(() => {
    if (!abierta) return
    setFecha(hoyBogota())
    setContados({})
    setBusqueda('')
    setError(null)
    setUuid(crypto.randomUUID())
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const todos = useMemo(() => [...items.productos, ...items.insumos], [items])
  const contadosLista = todos
    .map((item) => ({ item, base: enBase(item, contados[item.clave]) }))
    .filter((x): x is { item: ItemInventario; base: number } => x.base !== null)
  const diferencias = contadosLista
    .map((x) => ({ ...x, cambio: Math.round((x.base - x.item.existencia) * 10000) / 10000 }))
    .filter((x) => x.cambio !== 0)

  const cambiar = (item: ItemInventario, c: Partial<Contado>) =>
    setContados((antes) => ({ ...antes, [item.clave]: { ...(antes[item.clave] ?? { cantidad: null, unidad: item.unidad }), ...c } }))

  const revisar = (ev: React.FormEvent) => {
    ev.preventDefault()
    if (contadosLista.length === 0) {
      setError('Escribe lo que contaste de al menos un producto o insumo.')
      return
    }
    if (contadosLista.some((x) => x.base < 0)) {
      setError('Lo contado no puede ser negativo.')
      return
    }
    setError(null)
    setConfirmando(true)
  }

  const guardar = () =>
    registrar.mutate(
      { fecha, lineas: contadosLista.map((x) => ({ item: x.item, contado: x.base })), clientUuid: uuid },
      {
        onSuccess: (r) => {
          toast.success(
            r.ajustes === 0
              ? 'Conteo guardado: todo coincidía, no hubo que ajustar nada.'
              : `Conteo guardado: ${r.ajustes === 1 ? '1 ajuste' : `${r.ajustes} ajustes`}.`,
          )
          setConfirmando(false)
          alCambiar(false)
        },
      },
    )

  const grupo = (titulo: string, lista: ItemInventario[]) => {
    const visibles = lista.filter((i) => !busqueda.trim() || coincide(`${i.nombre} ${i.detalle}`, busqueda))
    if (visibles.length === 0) return null
    return (
      <section className="flex flex-col gap-1" aria-label={titulo}>
        <h3 className="text-sm font-semibold text-muted-foreground">{titulo}</h3>
        <ul className="divide-y divide-border">
          {visibles.map((item) => {
            const c = contados[item.clave]
            const opciones = item.unidad ? unidadesCompatibles(item.unidad) : []
            return (
              <li key={item.clave} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {item.nombre}
                    {item.detalle && <span className="text-muted-foreground"> · {item.detalle}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">En el sistema: {formatoCantidad(item.existencia, item.unidad)}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <div className="w-28">
                    <CampoCantidad
                      id={`ct-${item.clave}`}
                      aria-label={`Contado de ${item.nombre}${item.detalle ? ` ${item.detalle}` : ''}`}
                      valor={c?.cantidad ?? null}
                      alCambiar={(v) => cambiar(item, { cantidad: v })}
                    />
                  </div>
                  {opciones.length > 1 ? (
                    <Select value={c?.unidad ?? item.unidad ?? undefined} onValueChange={(v) => cambiar(item, { unidad: v as Unidad })}>
                      <SelectTrigger className="w-24" aria-label={`Unidad de ${item.nombre}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {opciones.map((u) => (
                          <SelectItem key={u} value={u}>
                            {NOMBRE_UNIDAD[u]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="flex w-24 items-center text-sm text-muted-foreground">{item.unidad ? NOMBRE_UNIDAD[item.unidad] : ''}</span>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </section>
    )
  }

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo="Contar todo el inventario"
        descripcion="Escribe lo que hay de cada cosa. Lo que dejes en blanco no se cuenta. Solo las diferencias quedan como ajustes."
      >
        <form onSubmit={revisar} noValidate className="flex flex-col gap-4">
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="ct-fecha">Fecha del conteo</FieldLabel>
            <Input id="ct-fecha" type="date" max={hoyBogota()} value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
            <FieldDescription>El día en que se contó.</FieldDescription>
          </Field>
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar un producto o insumo" />
          {grupo('Productos terminados', items.productos)}
          {grupo('Insumos y empaques', items.insumos)}
          {error && <FieldError>{error}</FieldError>}
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {contadosLista.length === 0
              ? 'Aún no has contado nada.'
              : `Contaste ${contadosLista.length} de ${todos.length}. ${
                  diferencias.length === 0 ? 'Todo coincide.' : `${diferencias.length} con diferencia.`
                }`}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
              Cancelar
            </Button>
            <Button type="submit">Revisar</Button>
          </div>
        </form>
      </HojaFormulario>
      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={setConfirmando}
        titulo="¿Guardar el conteo?"
        textoConfirmar="Guardar el conteo"
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          <div className="flex flex-col gap-2">
            {diferencias.length === 0 ? (
              <p>Todo lo que contaste coincide con el sistema. Se guarda el conteo sin ajustes.</p>
            ) : (
              <>
                <p>Estas diferencias quedan como ajustes por conteo:</p>
                <ul className="max-h-60 divide-y divide-border overflow-y-auto" aria-label="Diferencias del conteo">
                  {diferencias.map((x) => (
                    <li key={x.item.clave} className="flex justify-between gap-3 py-1">
                      <span className="min-w-0 truncate">{x.item.nombre}</span>
                      <span className="shrink-0 tabular-nums">{formatoCambio(x.cambio, x.item.unidad)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {contadosLista.length > diferencias.length && diferencias.length > 0 && (
              <p>
                {contadosLista.length - diferencias.length === 1
                  ? '1 producto coincide.'
                  : `${contadosLista.length - diferencias.length} productos coinciden.`}
              </p>
            )}
          </div>
        }
      />
    </>
  )
}
