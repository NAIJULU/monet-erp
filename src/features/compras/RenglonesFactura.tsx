import { Check } from 'lucide-react'
import { CampoCantidad } from '@/components/CamposNumericos'
import { SelectorBuscable } from '@/components/SelectorBuscable'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Pastillas } from '@/features/contabilidad/Pastillas'
import { precioPorUnidad, textoPrecio, unidadDePrecio, type DestinoLinea } from '@/lib/compras'
import { cantidadQueEntra, emparejeCompleto, emparejeConInsumo, type Empareje, type FacturaLeida, type RenglonFactura } from '@/lib/factura'
import { formatoCosto, formatoNumero } from '@/lib/formato'
import { unidadesCompatibles } from '@/lib/inventario'
import type { InsumoCompra } from '@/lib/queries/compras'
import type { Unidad } from '@/lib/tipos'
import { UNIDADES, convertir } from '@/lib/unidades'

const QUE_ES = [
  ['insumo', 'Ingrediente o empaque'],
  ['gasto', 'Otro gasto'],
  ['activo', 'Un equipo'],
] as const

const numero = (n: number) => formatoNumero(n, Number.isInteger(n) ? 0 : Number.isInteger(n * 100) ? 2 : 3)

/** «3 × 5 kg = entran 15 kg, a $ 12.000 por kg» */
function resultado(r: RenglonFactura, e: Empareje, insumo: InsumoCompra | undefined): string | null {
  const entra = cantidadQueEntra(r, e)
  if (entra === null || !e.unidad || e.contenido === null) return null
  const u = unidadDePrecio(insumo?.unidad_base ?? e.unidad)
  const enU = convertir(entra, e.unidad, u)
  const precio = textoPrecio(precioPorUnidad(r.valor, enU), u)
  const cuenta = e.contenido === 1 ? `Entran ${numero(entra)} ${e.unidad}` : `${numero(r.cantidad)} × ${numero(e.contenido)} ${e.unidad} = entran ${numero(entra)} ${e.unidad}`
  return precio ? `${cuenta}, a ${precio}.` : `${cuenta}.`
}

/**
 * Los renglones de la factura. Los valores no se tocan: solo se responde, la
 * primera vez, qué es cada cosa y cuánto trae. Lo ya aprendido llega lleno.
 */
export function RenglonesFactura({
  factura,
  emparejes,
  alCambiar,
  insumos,
  categorias,
  alCrearInsumo,
}: {
  factura: FacturaLeida
  emparejes: Empareje[]
  alCambiar: (indice: number, e: Empareje) => void
  insumos: InsumoCompra[]
  categorias: { id: number; nombre: string }[]
  alCrearInsumo: (indice: number, nombre: string) => void
}) {
  return (
    <ol className="flex flex-col gap-3" aria-label="Renglones de la factura">
      {factura.renglones.map((r, i) => {
        const e = emparejes[i]
        if (!e) return null
        const insumo = insumos.find((x) => x.id === e.insumo_id)
        const categoria = categorias.find((c) => c.id === e.categoria_id)
        const listo = emparejeCompleto(e)
        const unidades = insumo?.unidad_base ? unidadesCompatibles(insumo.unidad_base) : UNIDADES
        const cambiar = (cambio: Partial<Empareje>) => alCambiar(i, { ...e, ...cambio, aprendido: false, cambio: null })
        return (
          <li key={r.orden} className="rounded-xl border border-border p-3" aria-label={`Renglón ${i + 1}`}>
            <div className="mb-2 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {i + 1}. {r.descripcion}
                </p>
                <p className="text-sm text-muted-foreground">
                  En la factura: {numero(r.cantidad)}
                  {r.unidad ? ` ${r.unidad}` : ''}
                  {r.codigo ? ` · código ${r.codigo}` : ''}
                </p>
              </div>
              <p className="shrink-0 text-right font-semibold tabular-nums">
                {formatoCosto(r.valor)}
                {r.iva > 0 && <span className="block text-xs font-normal text-muted-foreground">IVA {formatoCosto(r.iva)}</span>}
              </p>
            </div>

            {e.aprendido && listo ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2">
                <p className="flex min-w-0 items-start gap-2 text-sm">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>
                    <span className="font-medium">{e.destino === 'insumo' ? insumo?.nombre : categoria?.nombre}</span>
                    {e.destino === 'insumo' && <span className="block text-muted-foreground">{resultado(r, e, insumo)}</span>}
                    {e.cambio && (
                      <span className="block text-muted-foreground">
                        La vez pasada la factura decía «{e.cambio}»: revisa que siga siendo lo mismo.
                      </span>
                    )}
                  </span>
                </p>
                <Button type="button" variant="outline" size="sm" aria-label={`Cambiar renglón ${i + 1}`} onClick={() => cambiar({})}>
                  Cambiar
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <Field>
                  <FieldLabel>¿Qué es?</FieldLabel>
                  <Pastillas
                    etiqueta={`Qué es el renglón ${i + 1}`}
                    envuelve
                    opciones={QUE_ES}
                    valor={(e.destino ?? '') as DestinoLinea}
                    alCambiar={(destino) => destino !== e.destino && cambiar({ destino, insumo_id: null, categoria_id: null })}
                  />
                </Field>

                {e.destino === 'insumo' && (
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                    <Field>
                      <FieldLabel htmlFor={`renglon-insumo-${r.orden}`}>¿Cuál?</FieldLabel>
                      <SelectorBuscable
                        id={`renglon-insumo-${r.orden}`}
                        opciones={insumos.map((x) => ({ valor: String(x.id), texto: x.nombre, detalle: x.tipo === 'empaque' ? 'Empaque' : null }))}
                        valor={e.insumo_id === null ? null : String(e.insumo_id)}
                        alCambiar={(v) => {
                          const elegido = insumos.find((x) => x.id === Number(v))
                          const base = elegido?.unidad_base ?? null
                          alCambiar(i, emparejeConInsumo(e, r, Number(v), base, base ? unidadDePrecio(base) : null))
                        }}
                        marcador="Elige o escribe"
                        etiquetaBuscar="Buscar ingrediente o empaque"
                        alCrear={(nombre) => alCrearInsumo(i, nombre)}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`renglon-contenido-${r.orden}`}>¿Cuánto trae cada uno?</FieldLabel>
                      <CampoCantidad id={`renglon-contenido-${r.orden}`} valor={e.contenido} alCambiar={(v) => cambiar({ contenido: v })} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`renglon-unidad-${r.orden}`}>Unidad</FieldLabel>
                      <Select value={e.unidad ?? undefined} onValueChange={(v) => cambiar({ unidad: v as Unidad })}>
                        <SelectTrigger id={`renglon-unidad-${r.orden}`} className="w-full">
                          <SelectValue placeholder="Elige" />
                        </SelectTrigger>
                        <SelectContent>
                          {unidades.map((x) => (
                            <SelectItem key={x} value={x}>
                              {x}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <FieldDescription className="sm:col-span-3">
                      {resultado(r, e, insumo) ??
                        `La factura trae ${numero(r.cantidad)}. Si cada uno es una caja de 5 kg, escribe 5 y elige kg; si se compra por unidad, escribe 1.`}
                    </FieldDescription>
                  </div>
                )}

                {e.destino === 'gasto' && (
                  <Field className="sm:max-w-sm">
                    <FieldLabel htmlFor={`renglon-categoria-${r.orden}`}>¿En qué se gastó?</FieldLabel>
                    <Select value={e.categoria_id === null ? undefined : String(e.categoria_id)} onValueChange={(v) => cambiar({ categoria_id: Number(v) })}>
                      <SelectTrigger id={`renglon-categoria-${r.orden}`} className="w-full">
                        <SelectValue placeholder="Elige" />
                      </SelectTrigger>
                      <SelectContent>
                        {categorias.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>
                            {c.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}

                {e.destino === 'activo' && (
                  <Field className="sm:max-w-sm">
                    <FieldLabel htmlFor={`renglon-equipo-${r.orden}`}>Qué equipo</FieldLabel>
                    <Input id={`renglon-equipo-${r.orden}`} value={e.descripcion} maxLength={120} onChange={(ev) => cambiar({ descripcion: ev.target.value })} />
                    <FieldDescription>Queda anotado como un equipo de la empresa: no entra al inventario ni cuenta como gasto del mes.</FieldDescription>
                  </Field>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
