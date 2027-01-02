import { CalendarDays, Minus, Plus, ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { CampoDescuento, FilasDescuento } from '@/components/CampoDescuento'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { descuentoDe, errorDescuento, etiquetaDescuento, repartirDescuento, valorDescuento, type DescuentoEscrito } from '@/lib/descuentos'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import type { ProductoEvento } from '@/lib/offline/db'
import { cn } from '@/lib/utils'

export interface LineaCobro {
  producto: ProductoEvento
  cantidad: number
  /** Su parte del descuento del cobro, en pesos. */
  descuento: number
}

/** Venta en pocos toques: producto → cantidad → método → cobrar. */
export function VentaRapida({
  productos,
  metodos,
  deshabilitada,
  puedeDescontar,
  motivoDeshabilitada,
  fecha,
  hoy,
  fechaSugerida,
  alCambiarFecha,
  alCobrar,
}: {
  productos: ProductoEvento[]
  metodos: { id: number; nombre: string }[]
  deshabilitada: boolean
  /** Solo la administración, igual que los precios de la feria. */
  puedeDescontar: boolean
  motivoDeshabilitada?: string
  /** Día con el que quedan las ventas (AAAA-MM-DD). Hoy, salvo que se esté cargando un día anterior. */
  fecha: string
  hoy: string
  /** Fecha del evento cuando ya pasó: se ofrece para cargar sus ventas con ese día. */
  fechaSugerida?: string
  alCambiarFecha: (fecha: string) => void
  alCobrar: (lineas: LineaCobro[], metodoId: number | null) => Promise<void> | void
}) {
  const [carrito, setCarrito] = useState<Record<number, number>>({})
  const [metodo, setMetodo] = useState<number | null>(metodos[0]?.id ?? null)
  const [escrito, setEscrito] = useState<DescuentoEscrito>(null)
  const [cobrando, setCobrando] = useState(false)
  const lineas = productos.filter((p) => (carrito[p.presentacion_id] ?? 0) > 0).map((p) => ({ producto: p, cantidad: carrito[p.presentacion_id] }))
  const subtotal = lineas.reduce((s, l) => s + l.cantidad * l.producto.precio_unitario, 0)
  const errorDelDescuento = errorDescuento(escrito, subtotal)
  const descuento = errorDelDescuento ? null : descuentoDe(escrito)
  const rebaja = valorDescuento(subtotal, descuento)
  const limpiar = () => {
    setCarrito({})
    setEscrito(null)
  }
  const cambiar = (id: number, delta: number) => setCarrito((c) => ({ ...c, [id]: Math.max(0, (c[id] ?? 0) + delta) }))
  const metodoActual = metodo ?? metodos[0]?.id ?? null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShoppingBag className="size-5 text-primary" aria-hidden="true" />
          Vender
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {deshabilitada && <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">{motivoDeshabilitada}</p>}
        {/* La fecha es secundaria: casi siempre es hoy. Se ve como una línea discreta y se toca para cambiarla. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <CalendarDays className="size-4" aria-hidden="true" />
          <span aria-hidden="true">Venta del</span>
          <Input
            id="vr-fecha"
            type="date"
            aria-label="Fecha de la venta"
            className="h-9 w-auto border-transparent bg-transparent px-1 text-sm text-foreground shadow-none hover:bg-muted focus-visible:bg-background dark:bg-transparent"
            max={hoy}
            value={fecha}
            disabled={deshabilitada}
            onChange={(e) => alCambiarFecha(e.target.value)}
          />
          {fecha !== hoy && <Badge variant="warning">Día anterior</Badge>}
          {fechaSugerida && fecha === hoy && !deshabilitada && (
            <Button type="button" variant="link" size="sm" className="min-h-11 px-0" onClick={() => alCambiarFecha(fechaSugerida)}>
              Usar la fecha del evento ({formatoFecha(fechaSugerida)})
            </Button>
          )}
        </div>
        {productos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Este evento no tiene productos con precio. La administración debe agregarlos.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {productos.map((p) => {
              const n = carrito[p.presentacion_id] ?? 0
              return (
                <button
                  key={p.presentacion_id}
                  type="button"
                  disabled={deshabilitada}
                  onClick={() => cambiar(p.presentacion_id, 1)}
                  className={cn(
                    'relative flex min-h-24 flex-col items-start justify-between gap-2 rounded-xl border p-3 text-left transition-[colors,transform] active:scale-[0.98] disabled:opacity-50',
                    n > 0 ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-muted',
                  )}
                >
                  {/* El nombre que oye el lector empieza por lo que se ve: «Agregar Envuelto · Unidad a $ 8.000». */}
                  <span className="pr-8 text-[1.0625rem] leading-snug font-semibold">
                    <span className="sr-only">Agregar </span>
                    {p.producto}
                    <span className="sr-only"> · {p.presentacion} a</span>
                  </span>
                  <span className="text-[0.9375rem] text-muted-foreground tabular-nums">{formatoPesos(p.precio_unitario)}</span>
                  {n > 0 && (
                    <span className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                      <span className="sr-only">, van </span>
                      {n}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        {lineas.length > 0 && (
          <div className="flex flex-col gap-3 rounded-xl bg-secondary/50 p-3">
            <ul className="flex flex-col gap-2">
              {lineas.map((l) => (
                <li key={l.producto.presentacion_id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate">{l.producto.producto}</span>
                  <span className="flex items-center gap-1" role="group" aria-label={`Cantidad de ${l.producto.producto}`}>
                    <Button variant="outline" size="icon" aria-label={`Quitar uno de ${l.producto.producto}`} onClick={() => cambiar(l.producto.presentacion_id, -1)}>
                      <Minus />
                    </Button>
                    <span className="w-8 text-center font-semibold tabular-nums">{l.cantidad}</span>
                    <Button variant="outline" size="icon" aria-label={`Agregar uno de ${l.producto.producto}`} onClick={() => cambiar(l.producto.presentacion_id, 1)}>
                      <Plus />
                    </Button>
                  </span>
                  <span className="w-24 text-right tabular-nums">{formatoPesos(l.cantidad * l.producto.precio_unitario)}</span>
                </li>
              ))}
            </ul>
            {puedeDescontar && <CampoDescuento id="vr-descuento" valor={escrito} alCambiar={setEscrito} subtotal={subtotal} />}
            {rebaja > 0 && <FilasDescuento subtotal={subtotal} descuento={rebaja} etiqueta={etiquetaDescuento(descuento)} />}
            <div role="radiogroup" aria-label="Método de pago" className="flex flex-wrap gap-2">
              {metodos.map((m) => (
                <Button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={metodoActual === m.id}
                  variant={metodoActual === m.id ? 'default' : 'outline'}
                  onClick={() => setMetodo(m.id)}
                >
                  {m.nombre}
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={limpiar}>
                Limpiar
              </Button>
              <Button
                size="lg"
                className="flex-1"
                disabled={deshabilitada || cobrando || errorDelDescuento !== null}
                onClick={async () => {
                  setCobrando(true)
                  try {
                    const partes = repartirDescuento(lineas.map((l) => l.cantidad * l.producto.precio_unitario), rebaja)
                    await alCobrar(lineas.map((l, i) => ({ ...l, descuento: partes[i] })), metodoActual)
                    limpiar()
                  } finally {
                    setCobrando(false)
                  }
                }}
              >
                Cobrar {formatoPesos(subtotal - rebaja)}
              </Button>
            </div>
            {fecha !== hoy && (
              <p className="text-sm text-muted-foreground">Esta venta quedará registrada el {formatoFecha(fecha, 'larga')}.</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
