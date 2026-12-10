import { Download, PackageSearch } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { csvKardex, estadoCuadre, nombreTipoKardex, productosBajoCosto, type EstadoCuadre, type ItemValorizado } from '@/lib/costeo'
import { descargarCSV } from '@/lib/descargas'
import { formatoCosto, formatoFecha, formatoPesos } from '@/lib/formato'
import { formatoCambio, formatoCantidad } from '@/lib/inventario'
import { useCostoRealProductos, useInventarioValorizado, useKardexValorizado, usePreciosActivos } from '@/lib/queries/inventario'
import { contar } from '@/lib/texto'
import { cn } from '@/lib/utils'
import { HistorialCosto } from '@/features/productos/HistorialCosto'

const ESTADO: Record<EstadoCuadre, { texto: string; variante: 'success' | 'warning' | 'danger' }> = {
  cuadra: { texto: 'Cuadra', variante: 'success' },
  falta_inicial: { texto: 'Falta el asiento de apertura', variante: 'warning' },
  diferencia: { texto: 'Por revisar', variante: 'danger' },
}

/** Lo que valen las capas del inventario frente al saldo de cada cuenta, y el kardex de cada ítem. */
export function InventarioValorizado() {
  const inv = useInventarioValorizado()
  const [clave, setClave] = useState<string | null>(null)

  if (inv.isPending) return <ListaCargando />
  if (inv.isError) return <ErrorCarga error={inv.error} alReintentar={() => inv.refetch()} />

  const { cuentas, items, inicio, por_contabilizar, sin_valorizar } = inv.data
  const descubiertos = items.filter((i) => i.descubierto)
  const inicial = cuentas.reduce((s, c) => s + c.inicial, 0)
  const elegido = items.find((i) => `${i.tipo}-${i.id}` === clave) ?? null

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Cada compra y cada producción entra al inventario con su costo, y lo que se vende, se gasta o se daña sale al costo de lo más
        antiguo. Aquí se compara lo que vale el inventario con lo que dicen los libros.
      </p>
      {sin_valorizar > 0 && (
        <Alert variant="destructive">
          <AlertTitle>{contar(sin_valorizar, 'movimiento de inventario no se pudo costear', 'movimientos de inventario no se pudieron costear')}</AlertTitle>
          <AlertDescription>Se reintenta solo al abrir «Por contabilizar». Si sigue igual, avisa a soporte.</AlertDescription>
        </Alert>
      )}
      {por_contabilizar > 0 && (
        <Alert>
          <AlertTitle>{contar(por_contabilizar, 'registro de inventario está por contabilizar', 'registros de inventario están por contabilizar')}</AlertTitle>
          <AlertDescription>
            Mientras tanto es normal que haya diferencias.{' '}
            <Link to="/contabilidad" className="font-medium text-primary underline">
              Ver «Por contabilizar»
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {inicial !== 0 && (
        <Alert>
          <AlertTitle>
            Inventario inicial{inicio ? ` al ${formatoFecha(inicio)}` : ''}: {formatoPesos(inicial)}
          </AlertTitle>
          <AlertDescription>
            Es lo que ya había antes de empezar la contabilidad. Entra a los libros con la{' '}
            <Link to="/contabilidad?vista=configuracion" className="font-medium text-primary underline">
              apertura
            </Link>
            , por la cuenta de cada renglón.
          </AlertDescription>
        </Alert>
      )}

      {cuentas.length === 0 ? (
        <EstadoVacio
          icono={PackageSearch}
          titulo="Sin inventario con costo"
          descripcion="Cuando se registre una compra de insumos o una producción, aquí aparece su valor."
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Cuenta</th>
                <th className="px-3 py-2 text-right font-medium">Vale el inventario</th>
                <th className="px-3 py-2 text-right font-medium">Dicen los libros</th>
                <th className="px-3 py-2 text-right font-medium">Diferencia</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {cuentas.map((c) => {
                const e = ESTADO[estadoCuadre(c)]
                return (
                  <tr key={c.cuenta_id}>
                    <td className="px-3 py-2">
                      {c.codigo} {c.nombre}
                      {c.inicial !== 0 && <span className="block text-xs text-muted-foreground">Inventario inicial: {formatoPesos(c.inicial)}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(c.capas)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(c.libros)}</td>
                    <td className={cn('px-3 py-2 text-right tabular-nums', c.diferencia !== 0 && 'font-medium')}>{formatoPesos(c.diferencia)}</td>
                    <td className="px-3 py-2">
                      <Badge variant={e.variante}>{e.texto}</Badge>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {descubiertos.length > 0 && (
        <section aria-labelledby="inv-descubiertos" className="rounded-2xl border border-warning/30 bg-warning-soft/40 p-4 text-sm">
          <h3 id="inv-descubiertos" className="font-semibold">
            Se gastó más de lo que había entrado
          </h3>
          <p className="text-muted-foreground">
            Su costo es estimado (el último que se conoce). Al registrar la compra que falta, la diferencia se ajusta sola.
          </p>
          <ul className="mt-2 divide-y divide-border">
            {descubiertos.map((i) => (
              <li key={`${i.tipo}-${i.id}`} className="flex items-center justify-between gap-3 py-1.5">
                <span>{i.nombre}</span>
                <span className="tabular-nums text-destructive">{formatoCantidad(i.cantidad, i.unidad)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <BajoCosto items={items} />

      <section aria-labelledby="inv-kardex" className="flex flex-col gap-3">
        <h3 id="inv-kardex" className="font-heading text-lg font-semibold">
          Historial de costo y movimientos de un ítem
        </h3>
        <Field className="sm:max-w-sm">
          <FieldLabel htmlFor="kardex-item">Insumo o producto</FieldLabel>
          <Select value={clave ?? ''} onValueChange={setClave}>
            <SelectTrigger id="kardex-item" className="w-full">
              <SelectValue placeholder="Elige un ítem" />
            </SelectTrigger>
            <SelectContent>
              {items.map((i) => (
                <SelectItem key={`${i.tipo}-${i.id}`} value={`${i.tipo}-${i.id}`}>
                  {i.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {elegido && (
          <>
            <div className="rounded-xl bg-card">
              <HistorialCosto item={{ tipo: elegido.tipo, id: elegido.id }} unidad={elegido.unidad} />
            </div>
            <Kardex item={elegido} />
          </>
        )}
      </section>
    </div>
  )
}

/** Productos cuyo costo real supera su precio activo más bajo. Es un aviso: no mueve la contabilidad. */
function BajoCosto({ items }: { items: ItemValorizado[] }) {
  const costos = useCostoRealProductos()
  const precios = usePreciosActivos()
  if (!costos.data || !precios.data) return null
  const lista = productosBajoCosto(costos.data, precios.data)
  const nombre = (id: number) => items.find((i) => i.tipo === 'producto' && i.id === id)?.nombre ?? `Producto #${id}`

  return (
    <section aria-labelledby="inv-bajo-costo" className="rounded-2xl border border-border bg-card p-4 text-sm">
      <h3 id="inv-bajo-costo" className="font-semibold">
        Se venden por debajo de lo que cuestan
      </h3>
      {lista.length === 0 ? (
        <p className="text-muted-foreground">Ningún producto con costo conocido se vende por debajo de lo que cuesta.</p>
      ) : (
        <>
          <p className="text-muted-foreground">
            El costo real de estos productos es mayor que su precio activo más bajo. Es un aviso para revisar el precio o la receta:
            no cambia la contabilidad, y no descuenta lo que cuesta venderlos.
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[32rem]">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Producto</th>
                  <th className="px-3 py-1.5 text-right font-medium">Cuesta</th>
                  <th className="px-3 py-1.5 text-right font-medium">Se vende a</th>
                  <th className="py-1.5 pl-3 text-right font-medium">Pierde por unidad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lista.map((b) => (
                  <tr key={b.presentacion_id}>
                    <td className="py-1.5 pr-3">{nombre(b.presentacion_id)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatoCosto(b.costo)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {formatoPesos(b.precio.precio_unitario)}
                      <span className="block text-xs text-muted-foreground">
                        {b.precio.canal === 'feria' ? 'Ferias y eventos' : (b.precio.cliente ?? 'General')} · {b.precio.regla}
                      </span>
                    </td>
                    <td className="py-1.5 pl-3 text-right font-medium tabular-nums text-destructive">{formatoCosto(b.diferencia)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

function Kardex({ item }: { item: ItemValorizado }) {
  const kardex = useKardexValorizado(item)
  if (kardex.isPending) return <ListaCargando />
  if (kardex.isError) return <ErrorCarga error={kardex.error} alReintentar={() => kardex.refetch()} />
  return (
    <>
      <div className="flex justify-end">
        <Button
          variant="outline"
          onClick={() => descargarCSV(`kardex-${item.nombre.replace(/\s+/g, '-').toLowerCase()}.csv`, csvKardex(kardex.data))}
        >
          <Download data-icon="inline-start" />
          Descargar movimientos
        </Button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Fecha</th>
              <th className="px-3 py-2 font-medium">Movimiento</th>
              <th className="px-3 py-2 text-right font-medium">Cantidad</th>
              <th className="px-3 py-2 text-right font-medium">Valor</th>
              <th className="px-3 py-2 text-right font-medium">Queda</th>
              <th className="px-3 py-2 text-right font-medium">Vale</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {kardex.data.map((f, i) => (
              <tr key={i}>
                <td className="px-3 py-2 whitespace-nowrap">{formatoFecha(f.fecha)}</td>
                <td className="px-3 py-2">
                  {nombreTipoKardex(f.tipo)}
                  {f.motivo && <span className="block text-xs text-muted-foreground">{f.motivo}</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{f.cantidad === 0 ? '' : formatoCambio(f.cantidad, item.unidad)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(f.valor)}</td>
                <td className={cn('px-3 py-2 text-right tabular-nums', f.saldo_cantidad < 0 && 'text-destructive')}>
                  {formatoCantidad(f.saldo_cantidad, item.unidad)}
                </td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{formatoPesos(f.saldo_valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
