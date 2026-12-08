import { toast } from 'sonner'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { CuentaContable } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { useAsignarCuenta, useCuentas, useCuentasTesoreria, useMapaContable } from '@/lib/queries/contabilidad'
import { contar } from '@/lib/texto'
import { SelectorCuenta } from './SelectorCuenta'

function textoCuenta(cuentas: CuentaContable[], id: number | null) {
  const c = cuentas.find((x) => x.id === id)
  return c ? `${c.codigo} · ${c.nombre}` : null
}

function Renglon({ nombre, inactivo, falta, children }: { nombre: string; inactivo?: boolean; falta?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="font-medium">{nombre}</span>
        {inactivo && <Badge variant="neutral">Inactivo</Badge>}
        {falta && <Badge variant="warning">Falta la cuenta</Badge>}
      </div>
      <div className="sm:w-80">{children}</div>
    </li>
  )
}

/** Categorías, métodos de pago y productos con la cuenta a la que van. */
export function Mapeo({ edita }: { edita: boolean }) {
  const mapa = useMapaContable()
  const cuentas = useCuentas()
  const tesoreria = useCuentasTesoreria()
  const asignar = useAsignarCuenta()

  if (mapa.isPending || cuentas.isPending || tesoreria.isPending) return <ListaCargando />
  if (mapa.isError) return <ErrorCarga error={mapa.error} alReintentar={() => mapa.refetch()} />
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} alReintentar={() => cuentas.refetch()} />
  if (tesoreria.isError) return <ErrorCarga error={tesoreria.error} alReintentar={() => tesoreria.refetch()} />

  const guardar = (que: 'categoria' | 'producto' | 'metodo_pago', id: number, destino: number | null) =>
    asignar.mutate(
      { que, id, destino },
      {
        onSuccess: (r) =>
          toast.success(
            r.contabilizados > 0
              ? `Guardado. ${contar(r.contabilizados, 'registro pendiente quedó contabilizado', 'registros pendientes quedaron contabilizados')}.`
              : 'Guardado.',
          ),
        onError: (e) => toast.error(mensajeError(e)),
      },
    )

  const cuentaDe = (id: number | null) => textoCuenta(cuentas.data, id) ?? 'Sin asignar'
  const cajaDe = (id: number | null) => tesoreria.data.find((t) => t.id === id)?.nombre ?? 'Sin asignar'

  const grupoCategorias = (tipo: 'gasto' | 'ingreso') => (
    <ul className="divide-y divide-border">
      {mapa.data.categorias
        .filter((c) => c.tipo === tipo)
        .map((c) => (
          <Renglon key={c.id} nombre={c.nombre} inactivo={!c.activo} falta={c.uso === 'libre' && c.cuenta_id === null && c.activo}>
            {c.uso !== 'libre' ? (
              <p className="text-sm text-muted-foreground">
                {c.uso === 'cobro_pedido' ? 'Baja lo que debe el cliente del pedido.' : 'Se contabiliza sola con cada venta de feria.'}
              </p>
            ) : edita ? (
              <SelectorCuenta
                id={`map-cat-${c.id}`}
                cuentas={cuentas.data}
                valor={c.cuenta_id}
                alCambiar={(id) => guardar('categoria', c.id, id)}
                permitirVacio
                etiqueta={`Cuenta de ${c.nombre}`}
              />
            ) : (
              <p className="text-sm">{cuentaDe(c.cuenta_id)}</p>
            )}
          </Renglon>
        ))}
    </ul>
  )

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Aquí se decide una sola vez a qué cuenta va cada cosa. Quien registra gastos, pagos o ventas no tiene que saberlo: lo que
        quede sin cuenta aparece en “Por contabilizar” y se contabiliza apenas se asigne.
      </p>
      <Card>
        <CardHeader>
          <CardTitle>Categorías de gastos</CardTitle>
          <CardDescription>La cuenta que recibe cada gasto registrado en Finanzas.</CardDescription>
        </CardHeader>
        <CardContent>{grupoCategorias('gasto')}</CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Categorías de ingresos</CardTitle>
          <CardDescription>Ingresos que no son ventas de pedidos ni de ferias.</CardDescription>
        </CardHeader>
        <CardContent>{grupoCategorias('ingreso')}</CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Métodos de pago</CardTitle>
          <CardDescription>A qué caja o banco entra o de cuál sale la plata con cada método.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {mapa.data.metodos_pago.map((m) => (
              <Renglon key={m.id} nombre={m.nombre} inactivo={!m.activo} falta={m.cuenta_tesoreria_id === null && m.activo}>
                {edita ? (
                  <Select
                    value={m.cuenta_tesoreria_id === null ? 'ninguna' : String(m.cuenta_tesoreria_id)}
                    onValueChange={(v) => guardar('metodo_pago', m.id, v === 'ninguna' ? null : Number(v))}
                  >
                    <SelectTrigger className="w-full" aria-label={`Caja o banco de ${m.nombre}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ninguna">Sin asignar</SelectItem>
                      {tesoreria.data
                        .filter((t) => t.activo || t.id === m.cuenta_tesoreria_id)
                        .map((t) => (
                          <SelectItem key={t.id} value={String(t.id)}>
                            {t.nombre}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-sm">{cajaDe(m.cuenta_tesoreria_id)}</p>
                )}
              </Renglon>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Productos</CardTitle>
          <CardDescription>La cuenta de ingresos de cada producto cuando se vende.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {mapa.data.productos.map((p) => (
              <Renglon key={p.id} nombre={p.nombre} inactivo={!p.activo} falta={p.cuenta_id === null && p.activo}>
                {edita ? (
                  <SelectorCuenta
                    id={`map-prod-${p.id}`}
                    cuentas={cuentas.data}
                    valor={p.cuenta_id}
                    alCambiar={(id) => guardar('producto', p.id, id)}
                    clases={[4]}
                    permitirVacio
                    etiqueta={`Cuenta de ingresos de ${p.nombre}`}
                  />
                ) : (
                  <p className="text-sm">{cuentaDe(p.cuenta_id)}</p>
                )}
              </Renglon>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
