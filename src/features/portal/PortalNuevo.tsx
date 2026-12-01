import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorCantidades } from '@/components/pedidos/SelectorCantidades'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoNumero, formatoPesos, hoyBogota } from '@/lib/formato'
import { totalBorrador } from '@/lib/pedidos'
import { precioAplicable } from '@/lib/precios'
import { useReglasPrecio } from '@/lib/queries/clientes'
import { useCrearPedidoPortal, usePresentacionesActivas } from '@/lib/queries/pedidos'
import { textoONulo } from '@/lib/texto'

export function PortalNuevo() {
  const { data: perfil } = usePerfil()
  const presentaciones = usePresentacionesActivas()
  const reglas = useReglasPrecio()
  const crear = useCrearPedidoPortal()
  const navigate = useNavigate()
  const [cantidades, setCantidades] = useState<Record<number, number>>({})
  const [fecha, setFecha] = useState('')
  const [notas, setNotas] = useState('')
  const [revisando, setRevisando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (presentaciones.isPending) return <ListaCargando />
  if (presentaciones.isError) return <ErrorCarga error={presentaciones.error} alReintentar={() => presentaciones.refetch()} />

  // Vista previa con las mismas reglas que usa privado.precio_para (las del cliente y las de todos los
  // mayoristas, que la RLS deja leer); el servidor vuelve a calcular el precio al enviar.
  const precioDe = (presentacionId: number, cantidad: number) => {
    const r = precioAplicable(reglas.data ?? [], { clienteId: perfil?.cliente_id ?? null, presentacionId, cantidad, canal: 'mayorista' })
    return { precio: r?.precio_unitario ?? null, regla: null }
  }
  const lineas = presentaciones.data
    .filter((p) => (cantidades[p.id] ?? 0) > 0)
    .map((p) => ({ presentacion: p, cantidad: cantidades[p.id], precio: precioDe(p.id, cantidades[p.id]).precio }))
  const resumen = totalBorrador(lineas.map((l) => ({ cantidad: l.cantidad, precio_unitario: l.precio })))

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/portal">
          <ArrowLeft data-icon="inline-start" />
          Mis pedidos
        </Link>
      </Button>
      <EncabezadoPagina titulo="Nuevo pedido" descripcion="Elige cantidades; verás tu precio acordado antes de enviar." />
      <FieldGroup>
        <Field data-invalid={Boolean(error)}>
          <FieldLabel>Productos</FieldLabel>
          <SelectorCantidades
            presentaciones={presentaciones.data}
            cantidades={cantidades}
            alCambiarCantidad={(id, n) => setCantidades((c) => ({ ...c, [id]: n }))}
            precioDe={precioDe}
            textoSinPrecio="Precio por confirmar con Monet"
          />
          {error && <FieldError>{error}</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor="pn-fecha">¿Para cuándo lo necesitas?</FieldLabel>
          <Input id="pn-fecha" type="date" min={hoyBogota()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="pn-notas">Notas (opcional)</FieldLabel>
          <Textarea id="pn-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Horario de entrega, dirección…" />
          <FieldDescription>Monet verá estas notas con tu pedido.</FieldDescription>
        </Field>
      </FieldGroup>

      <Card className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 mt-6 shadow-lg md:bottom-4">
        <CardContent className="flex items-center justify-between gap-3">
          <div aria-live="polite">
            <p className="text-sm text-muted-foreground">
              {formatoNumero(resumen.unidades)} {resumen.unidades === 1 ? 'unidad' : 'unidades'}
            </p>
            <p className="font-heading text-xl font-semibold tabular-nums">
              {formatoPesos(resumen.total)}
              {resumen.sinPrecio > 0 && <span className="ml-1 text-xs font-normal text-warning">+ precio por confirmar</span>}
            </p>
          </div>
          <Button
            size="lg"
            onClick={() => {
              if (lineas.length === 0) return setError('Agrega al menos un producto.')
              setError(null)
              crear.reset()
              setRevisando(true)
            }}
          >
            Revisar pedido
          </Button>
        </CardContent>
      </Card>

      <ConfirmarAccion
        abierta={revisando}
        alCambiar={setRevisando}
        titulo="¿Enviar este pedido a Monet?"
        textoConfirmar="Enviar pedido"
        pendiente={crear.isPending}
        error={crear.isError ? mensajeError(crear.error) : null}
        alConfirmar={() =>
          crear.mutate(
            {
              lineas: lineas.map((l) => ({ presentacion_id: l.presentacion.id, cantidad: l.cantidad })),
              fechaSolicitada: fecha || null,
              notas: textoONulo(notas),
            },
            {
              onSuccess: (id) => {
                toast.success(`Pedido #${id} enviado. Monet te lo confirmará por aquí.`)
                navigate(`/portal/pedidos/${id}`, { replace: true })
              },
            },
          )
        }
        descripcion={
          <div className="flex flex-col gap-2">
            <ul className="divide-y divide-border rounded-lg border border-border">
              {lineas.map((l) => (
                <li key={l.presentacion.id} className="flex justify-between gap-3 px-3 py-2 text-foreground">
                  <span>
                    {formatoNumero(l.cantidad)} × {l.presentacion.producto}
                  </span>
                  <span className="tabular-nums">{l.precio === null ? 'Por confirmar' : formatoPesos(l.precio * l.cantidad)}</span>
                </li>
              ))}
            </ul>
            <p className="text-foreground">
              Total: <strong>{formatoPesos(resumen.total)}</strong>
              {resumen.sinPrecio > 0 && ' más los productos con precio por confirmar'}
            </p>
            {fecha && <p>Para el {formatoFecha(fecha, 'larga')}.</p>}
            <p>Podrás cancelarlo mientras Monet no lo haya confirmado.</p>
          </div>
        }
      />
    </>
  )
}
