import { LockKeyhole } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CampoDescuento, FilasDescuento } from '@/components/CampoDescuento'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { useVolver } from '@/components/layout/useEncabezado'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorCantidades } from '@/components/pedidos/SelectorCantidades'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { descuentoDe, errorDescuento, etiquetaDescuento, valorDescuento, type DescuentoEscrito } from '@/lib/descuentos'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoNumero, formatoPesos, hoyBogota } from '@/lib/formato'
import { totalBorrador } from '@/lib/pedidos'
import { precioAplicable } from '@/lib/precios'
import { useClientes, useReglasPrecio } from '@/lib/queries/clientes'
import { useCrearPedido, usePresentacionesActivas } from '@/lib/queries/pedidos'
import { textoONulo } from '@/lib/texto'
import { MARCA } from '@/lib/marca'

export function NuevoPedido() {
  useVolver('/pedidos', 'Pedidos')
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const clientes = useClientes()
  const reglas = useReglasPrecio()
  const presentaciones = usePresentacionesActivas()
  const crear = useCrearPedido()

  const [clienteId, setClienteId] = useState<number | null>(params.get('cliente') ? Number(params.get('cliente')) : null)
  const [cantidades, setCantidades] = useState<Record<number, number>>({})
  const [manuales, setManuales] = useState<Record<number, number | null | undefined>>({})
  const [descuentoEscrito, setDescuentoEscrito] = useState<DescuentoEscrito>(null)
  const hoy = hoyBogota()
  const [fechaPedido, setFechaPedido] = useState(hoy)
  const [fecha, setFecha] = useState('')
  const [notas, setNotas] = useState('')
  const [notaInterna, setNotaInterna] = useState('')
  const [revisando, setRevisando] = useState(false)
  const [errores, setErrores] = useState<{ cliente?: string; productos?: string; precios?: string; fechaPedido?: string; fecha?: string }>({})
  const diaAnterior = fechaPedido !== '' && fechaPedido < hoy

  const precioDe = (presentacionId: number, cantidad: number) => {
    const r =
      clienteId === null
        ? null
        : precioAplicable(reglas.data ?? [], { clienteId, presentacionId, cantidad, canal: 'mayorista' })
    return { precio: r?.precio_unitario ?? null, regla: r?.nombre ?? null }
  }

  const lineas = useMemo(
    () =>
      (presentaciones.data ?? [])
        .filter((p) => (cantidades[p.id] ?? 0) > 0)
        .map((p) => {
          const cantidad = cantidades[p.id]
          const manual = manuales[p.id]
          return {
            presentacion: p,
            cantidad,
            manual,
            precio: manual !== undefined ? manual : precioDe(p.id, cantidad).precio,
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presentaciones.data, cantidades, manuales, clienteId, reglas.data],
  )
  const resumen = totalBorrador(lineas.map((l) => ({ cantidad: l.cantidad, precio_unitario: l.precio })))
  const errorDelDescuento = errorDescuento(descuentoEscrito, resumen.total)
  const descuento = errorDelDescuento ? null : descuentoDe(descuentoEscrito)
  const rebaja = valorDescuento(resumen.total, descuento)
  const total = resumen.total - rebaja
  const cliente = clientes.data?.find((c) => c.id === clienteId)

  if (presentaciones.isPending || clientes.isPending) return <ListaCargando />
  if (presentaciones.isError) return <ErrorCarga error={presentaciones.error} alReintentar={() => presentaciones.refetch()} />
  if (clientes.isError) return <ErrorCarga error={clientes.error} alReintentar={() => clientes.refetch()} />

  const revisar = () => {
    const e: typeof errores = {}
    if (clienteId === null) e.cliente = 'Elige el cliente.'
    if (lineas.length === 0) e.productos = 'Agrega al menos un producto.'
    if (lineas.some((l) => l.manual === null)) e.precios = 'Escribe el precio manual o vuelve al precio acordado.'
    if (!fechaPedido) e.fechaPedido = 'Elige la fecha del pedido.'
    else if (fechaPedido > hoy) e.fechaPedido = 'La fecha del pedido no puede ser futura.'
    else if (fecha && fecha < fechaPedido) e.fecha = 'La entrega no puede ser anterior a la fecha del pedido.'
    setErrores(e)
    // El campo del descuento ya muestra su propio error.
    if (Object.keys(e).length === 0 && !errorDelDescuento) setRevisando(true)
  }

  const enviar = () =>
    crear.mutate(
      {
        clienteId: clienteId!,
        lineas: lineas.map((l) => ({
          presentacion_id: l.presentacion.id,
          cantidad: l.cantidad,
          ...(l.manual !== undefined && l.manual !== null ? { precio_unitario: l.manual } : {}),
        })),
        fechaSolicitada: fecha || null,
        notas: textoONulo(notas),
        notaInterna: textoONulo(notaInterna),
        fechaPedido: diaAnterior ? fechaPedido : null,
        descuento,
      },
      {
        onSuccess: (id) => {
          toast.success(`Pedido #${id} creado.`)
          navigate(`/pedidos/${id}`, { replace: true })
        },
      },
    )

  return (
    <>
      <EncabezadoPagina titulo="Nuevo pedido" />
      <FieldGroup>
        <Field data-invalid={Boolean(errores.cliente)}>
          <FieldLabel htmlFor="np-cliente">Cliente</FieldLabel>
          <Select value={clienteId === null ? undefined : String(clienteId)} onValueChange={(v) => setClienteId(Number(v))}>
            <SelectTrigger id="np-cliente" className="w-full" aria-invalid={Boolean(errores.cliente)}>
              <SelectValue placeholder="Elige el cliente" />
            </SelectTrigger>
            <SelectContent>
              {clientes.data
                .filter((c) => c.activo)
                .map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.nombre}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {errores.cliente && <FieldError>{errores.cliente}</FieldError>}
        </Field>

        <Field data-invalid={Boolean(errores.productos || errores.precios)}>
          <FieldLabel>Productos</FieldLabel>
          {clienteId === null ? (
            <FieldDescription>Elige el cliente para ver los productos con sus precios acordados.</FieldDescription>
          ) : (
            <SelectorCantidades
              presentaciones={presentaciones.data}
              cantidades={cantidades}
              alCambiarCantidad={(id, n) => setCantidades((c) => ({ ...c, [id]: n }))}
              precioDe={precioDe}
              manuales={manuales}
              alCambiarManual={(id, v) => setManuales((m) => ({ ...m, [id]: v }))}
            />
          )}
          {errores.productos && <FieldError>{errores.productos}</FieldError>}
          {errores.precios && <FieldError>{errores.precios}</FieldError>}
          {lineas.length > 0 && (
            <CampoDescuento id="np-descuento" valor={descuentoEscrito} alCambiar={setDescuentoEscrito} subtotal={resumen.total} />
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errores.fechaPedido)}>
            <FieldLabel htmlFor="np-fecha-pedido">Fecha del pedido</FieldLabel>
            <Input
              id="np-fecha-pedido"
              type="date"
              max={hoy}
              value={fechaPedido}
              aria-invalid={Boolean(errores.fechaPedido)}
              onChange={(e) => setFechaPedido(e.target.value)}
            />
            {errores.fechaPedido ? (
              <FieldError>{errores.fechaPedido}</FieldError>
            ) : (
              <FieldDescription>
                {diaAnterior ? 'Quedará registrado con esta fecha, no con la de hoy.' : 'Cámbiala si el pedido es de un día anterior.'}
              </FieldDescription>
            )}
          </Field>
          <Field data-invalid={Boolean(errores.fecha)}>
            <FieldLabel htmlFor="np-fecha">Fecha de entrega</FieldLabel>
            <Input
              id="np-fecha"
              type="date"
              min={fechaPedido || hoy}
              value={fecha}
              aria-invalid={Boolean(errores.fecha)}
              onChange={(e) => setFecha(e.target.value)}
            />
            {errores.fecha && <FieldError>{errores.fecha}</FieldError>}
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="np-notas">Notas para el cliente</FieldLabel>
          <Textarea id="np-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} />
          <FieldDescription>Aparecen en el resumen que se le comparte al cliente.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="np-interna" className="flex items-center gap-1.5">
            <LockKeyhole className="size-3.5 text-cacao" aria-hidden="true" /> Nota interna (opcional)
          </FieldLabel>
          <Textarea id="np-interna" rows={2} value={notaInterna} onChange={(e) => setNotaInterna(e.target.value)} />
          <FieldDescription>Solo la ve el equipo de {MARCA.nombre}.</FieldDescription>
        </Field>
      </FieldGroup>

      <Card className="sticky bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 mt-6 shadow-lg md:bottom-4">
        <CardContent className="flex items-center justify-between gap-3">
          <div aria-live="polite">
            <p className="text-sm text-muted-foreground">
              {formatoNumero(resumen.unidades)} {resumen.unidades === 1 ? 'unidad' : 'unidades'}
            </p>
            {rebaja > 0 && <p className="text-sm text-muted-foreground tabular-nums">Descuento {formatoPesos(-rebaja)}</p>}
            <p className="text-xl font-semibold tracking-tight tabular-nums">
              {formatoPesos(total)}
              {resumen.sinPrecio > 0 && <span className="ml-1 text-xs font-normal text-warning">+ {resumen.sinPrecio} sin precio</span>}
            </p>
          </div>
          <Button size="lg" onClick={revisar}>
            Revisar pedido
          </Button>
        </CardContent>
      </Card>

      <ConfirmarAccion
        abierta={revisando}
        alCambiar={(v) => {
          setRevisando(v)
          if (!v) crear.reset()
        }}
        titulo={`Pedido para ${cliente?.nombre ?? ''}`}
        textoConfirmar="Crear pedido"
        pendiente={crear.isPending}
        error={crear.isError ? mensajeError(crear.error) : null}
        alConfirmar={enviar}
        descripcion={
          <div className="flex flex-col gap-2">
            <ul className="divide-y divide-border rounded-lg border border-border">
              {lineas.map((l) => (
                <li key={l.presentacion.id} className="flex justify-between gap-3 px-3 py-2 text-foreground">
                  <span>
                    {formatoNumero(l.cantidad)} × {l.presentacion.producto}
                    {l.manual !== undefined && <span className="text-muted-foreground"> (precio manual)</span>}
                  </span>
                  <span className="tabular-nums">{l.precio === null ? 'Por confirmar' : formatoPesos(l.precio * l.cantidad)}</span>
                </li>
              ))}
            </ul>
            {rebaja > 0 && <FilasDescuento subtotal={resumen.total} descuento={rebaja} etiqueta={etiquetaDescuento(descuento)} />}
            <p className="text-foreground">
              Total: <strong>{formatoPesos(total)}</strong>
              {resumen.sinPrecio > 0 && ' más los productos con precio por confirmar'}
            </p>
            {diaAnterior && (
              <p className="text-foreground">
                Fecha del pedido: <strong>{formatoFecha(fechaPedido, 'larga')}</strong>
              </p>
            )}
            {fecha && <p>Entrega: {formatoFecha(fecha, 'larga')}</p>}
            <p>El servidor aplica las reglas de precio vigentes al guardar.</p>
          </div>
        }
      />
    </>
  )
}
