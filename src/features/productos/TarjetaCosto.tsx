import { Info, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { InsigniaCosto } from '@/components/Insignias'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { productosBajoCosto } from '@/lib/costeo'
import { margen, TEXTO_FALTA, type CostoReceta, type MotivoFalta } from '@/lib/costos'
import { formatoCosto, formatoFecha, formatoPesos } from '@/lib/formato'
import { useCostoRealProductos } from '@/lib/queries/inventario'
import { describirRango } from '@/lib/precios'
import type { Cliente, ReglaPrecio } from '@/lib/tipos'

function porcentaje(p: number) {
  return new Intl.NumberFormat('es-CO', { style: 'percent', maximumFractionDigits: 0 }).format(p)
}

export function TarjetaCosto({
  costo,
  presentacionId,
  reglas,
  clientes,
  alConfirmar,
}: {
  costo: CostoReceta
  presentacionId: number
  reglas: ReglaPrecio[]
  clientes: Cliente[]
  alConfirmar: () => void
}) {
  const [propios, setPropios] = useState(false)
  const real = useCostoRealProductos().data?.find((c) => c.presentacion_id === presentacionId)
  const hayDelegables = costo.lineas.some((l) => l.delegable)
  const valor = propios ? costo.costoPropio : costo.costoDelegando
  const aprox = costo.estado === 'aproximado' ? '≈ ' : ''

  const motivos = Object.entries(
    costo.lineas.reduce<Record<string, number>>((acc, l) => {
      if (l.falta && l.falta !== 'base_pendiente') acc[l.falta] = (acc[l.falta] ?? 0) + 1
      return acc
    }, {}),
  ) as [MotivoFalta, number][]

  const precios = reglas
    .filter(
      (r) =>
        r.estado === 'activa' &&
        r.precio_unitario !== null &&
        (r.presentacion_id === null || r.presentacion_id === presentacionId),
    )
    .sort((a, b) => Number(a.canal !== 'feria') - Number(b.canal !== 'feria') || (b.precio_unitario ?? 0) - (a.precio_unitario ?? 0))
  const nombreCliente = (id: number | null) => clientes.find((c) => c.id === id)?.nombre ?? 'General'
  // Aviso: el costo real supera el precio activo más bajo.
  const bajoCosto = real
    ? productosBajoCosto(
        [real],
        precios.map((r) => ({
          regla_id: r.id,
          presentacion_id: r.presentacion_id,
          precio_unitario: r.precio_unitario ?? 0,
          regla: r.nombre,
          cliente: r.cliente_id === null ? null : nombreCliente(r.cliente_id),
          canal: r.canal,
        })),
      )[0]
    : undefined

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
          Costo y margen <InsigniaCosto estado={costo.estado} />
        </CardTitle>
        <CardDescription>Por unidad vendida. No incluye la mano de obra de la dueña en la mezcla.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {costo.pendientesBase > 0 && (
          <Alert className="border-warning/30 bg-warning-soft/50">
            <TriangleAlert className="text-warning" />
            <AlertTitle>
              {costo.pendientesBase} {costo.pendientesBase === 1 ? 'valor' : 'valores'} sin confirmar
            </AlertTitle>
            <AlertDescription>
              <p>No se sabe si son por helado o por tanda, así que no se usan para calcular costo ni margen.</p>
              <Button size="sm" className="mt-2" onClick={alConfirmar}>
                Confirmar valores
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {motivos.length > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {motivos.map(([motivo, n]) => (
              <li key={motivo}>
                • {TEXTO_FALTA[motivo]} ({n})
              </li>
            ))}
          </ul>
        )}
        {costo.estado === 'sin_lineas' && (
          <p className="text-sm text-muted-foreground">Agrega los insumos de la receta para calcular el costo.</p>
        )}

        {valor !== null && (
          <>
            <div>
              <p className="text-sm text-muted-foreground">Costo por unidad</p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {aprox}
                {formatoCosto(valor)}
              </p>
              {costo.estado === 'aproximado' && (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-warning">
                  <Info className="size-4" aria-hidden="true" /> Incluye valores aproximados.
                </p>
              )}
            </div>
            {hayDelegables && (
              <div className="rounded-xl bg-secondary/60 p-3">
                <div className="flex items-center gap-3">
                  <Switch id="procesos-propios" checked={propios} onCheckedChange={setPropios} />
                  <Label htmlFor="procesos-propios" className="leading-snug">
                    La dueña hace los procesos delegables
                  </Label>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {propios
                    ? `Esos procesos no se pagan: el costo baja ${formatoCosto(costo.ahorroPropio)} por unidad. Su tiempo no está costeado.`
                    : `Pagándolos a otra persona cuestan ${formatoCosto(costo.ahorroPropio)} por unidad.`}
                </p>
              </div>
            )}
          </>
        )}

        {real && (real.ultimo_costo !== null || real.en_uso_costo !== null) && (
          <div className="rounded-xl border border-border p-3 text-sm">
            <h3 className="font-semibold">Costo real del último lote</h3>
            {real.ultimo_costo !== null ? (
              <>
                {real.ultimo_costo > 0 ? (
                  <>
                    <p className="text-2xl font-semibold tracking-tight tabular-nums">
                      {real.ultimo_estimado ? '≈ ' : ''}
                      {formatoCosto(real.ultimo_costo)}
                    </p>
                    <p className="text-muted-foreground">
                      Por unidad, con lo que de verdad costaron los insumos del lote del {formatoFecha(real.ultimo_fecha)}.
                      {valor !== null && ` La receta dice ${aprox}${formatoCosto(valor)}.`}
                    </p>
                  </>
                ) : (
                  <p className="text-muted-foreground">Sin costo todavía: el lote del {formatoFecha(real.ultimo_fecha)} no tiene costo.</p>
                )}
                {real.ultimo_incompleto && (
                  <p className="mt-1 text-warning">Le falta costo: la receta tiene insumos sin cantidad o procesos sin valor.</p>
                )}
                {real.ultimo_estimado && !real.ultimo_incompleto && (
                  <p className="mt-1 text-warning">Es estimado: se hizo con insumos que no tenían compra registrada.</p>
                )}
              </>
            ) : (
              <p className="text-muted-foreground">Aún no hay producciones con costo.</p>
            )}
            {real.en_uso_costo !== null && real.en_uso_costo !== real.ultimo_costo && (
              <p className="mt-1 text-muted-foreground">
                Lo que se está vendiendo hoy es del lote del {formatoFecha(real.en_uso_fecha)} y costó {formatoCosto(real.en_uso_costo)} por
                unidad.
              </p>
            )}
            {bajoCosto && (
              <p className="mt-1 font-medium text-destructive">
                Se vende por debajo de lo que cuesta: a {formatoPesos(bajoCosto.precio.precio_unitario)} (
                {bajoCosto.precio.canal === 'feria' ? 'Ferias y eventos' : (bajoCosto.precio.cliente ?? 'General')}) se pierden{' '}
                {formatoCosto(bajoCosto.diferencia)} por unidad.
              </p>
            )}
          </div>
        )}

        <div>
          <h3 className="mb-2 text-sm font-semibold">Precios y margen</h3>
          {precios.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay precios activos para este producto.</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {precios.map((r) => {
                const m = valor !== null && r.precio_unitario ? margen(r.precio_unitario, valor) : null
                return (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">{r.canal === 'feria' ? 'Ferias y eventos' : nombreCliente(r.cliente_id)}</p>
                      <p className="text-muted-foreground">{describirRango(r.cantidad_min, r.cantidad_max)}</p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-semibold">{formatoPesos(r.precio_unitario)}</p>
                      <p className={m && m.utilidad < 0 ? 'text-destructive' : 'text-muted-foreground'}>
                        {m ? `Margen ${aprox}${formatoPesos(m.utilidad)} (${porcentaje(m.porcentaje)})` : 'Margen sin calcular'}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
