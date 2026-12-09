import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { CuentaContable, MapaContable } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoCosto } from '@/lib/formato'
import { NOMBRE_CONCEPTO, type ConceptoRetencion } from '@/lib/impuestos'
import { useAsignarCuenta, useCuentas, useCuentasTesoreria, useFijarTratamiento, useMapaContable } from '@/lib/queries/contabilidad'
import { useAsignarConceptoRetencion } from '@/lib/queries/impuestos'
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

/** Si un gasto va al mes o se reparte entre lo producido, y a cuántos pesos por unidad. */
function Tratamiento({ categoria }: { categoria: MapaContable['categorias'][number] }) {
  const fijar = useFijarTratamiento()
  const [tasa, setTasa] = useState(categoria.tasa_por_unidad)
  useEffect(() => setTasa(categoria.tasa_por_unidad), [categoria.tasa_por_unidad])

  const guardar = (tratamiento: 'gasto' | 'costo_indirecto', cifra: number | null) =>
    fijar.mutate(
      { categoriaId: categoria.id, tratamiento, tasa: cifra },
      {
        onSuccess: () => toast.success('Guardado.'),
        onError: (e) => {
          setTasa(categoria.tasa_por_unidad)
          toast.error(mensajeError(e))
        },
      },
    )

  return (
    <>
      <Select value={categoria.tratamiento} onValueChange={(v) => guardar(v as 'gasto' | 'costo_indirecto', null)}>
        <SelectTrigger className="w-full" aria-label={`Cómo se lleva ${categoria.nombre}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="gasto">Gasto del mes</SelectItem>
          <SelectItem value="costo_indirecto">Costo de lo producido</SelectItem>
        </SelectContent>
      </Select>
      {categoria.tratamiento === 'costo_indirecto' && (
        <div className="flex flex-col gap-1">
          <CampoMoneda
            aria-label={`Pesos por unidad producida de ${categoria.nombre}`}
            placeholder="Pesos por unidad producida"
            valor={tasa}
            alCambiar={setTasa}
            onBlur={() => {
              const cifra = tasa !== null && tasa > 0 ? tasa : null
              if (cifra !== categoria.tasa_por_unidad) guardar('costo_indirecto', cifra)
            }}
          />
          <p className="text-xs text-muted-foreground">
            {categoria.tasa_por_unidad === null
              ? 'Sin cifra: todavía no se reparte nada.'
              : 'Cada unidad que se produzca suma esta cifra a su costo. Los lotes ya producidos no cambian.'}
          </p>
        </div>
      )}
    </>
  )
}

/** Categorías, métodos de pago y productos con la cuenta a la que van. */
export function Mapeo({ edita }: { edita: boolean }) {
  const mapa = useMapaContable()
  const cuentas = useCuentas()
  const tesoreria = useCuentasTesoreria()
  const asignar = useAsignarCuenta()
  const asignarConcepto = useAsignarConceptoRetencion()

  if (mapa.isPending || cuentas.isPending || tesoreria.isPending) return <ListaCargando />
  if (mapa.isError) return <ErrorCarga error={mapa.error} alReintentar={() => mapa.refetch()} />
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} alReintentar={() => cuentas.refetch()} />
  if (tesoreria.isError) return <ErrorCarga error={tesoreria.error} alReintentar={() => tesoreria.refetch()} />

  const guardar = (
    que: Parameters<typeof asignar.mutate>[0]['que'],
    id: number,
    destino: number | null,
  ) =>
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
          <Renglon
            key={c.id}
            nombre={c.nombre}
            inactivo={!c.activo}
            falta={(c.uso === 'libre' || c.uso === 'compra') && c.cuenta_id === null && c.activo}
          >
            {c.uso === 'cobro_pedido' || c.uso === 'venta_feria' ? (
              <p className="text-sm text-muted-foreground">
                {c.uso === 'cobro_pedido' ? 'Baja lo que debe el cliente del pedido.' : 'Se contabiliza sola con cada venta de feria.'}
              </p>
            ) : edita ? (
              <div className="flex flex-col gap-1.5">
                <SelectorCuenta
                  id={`map-cat-${c.id}`}
                  cuentas={cuentas.data}
                  valor={c.cuenta_id}
                  alCambiar={(id) => guardar('categoria', c.id, id)}
                  permitirVacio
                  etiqueta={`Cuenta de ${c.nombre}`}
                />
                {tipo === 'gasto' && c.uso === 'libre' && (
                  <Select
                    value={c.concepto_retencion ?? 'ninguna'}
                    onValueChange={(v) =>
                      asignarConcepto.mutate(
                        { categoriaId: c.id, concepto: v === 'ninguna' ? null : (v as ConceptoRetencion) },
                        { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) },
                      )
                    }
                  >
                    <SelectTrigger className="w-full" aria-label={`Retención de ${c.nombre}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ninguna">Sin retención</SelectItem>
                      {(Object.keys(NOMBRE_CONCEPTO) as ConceptoRetencion[]).map((k) => (
                        <SelectItem key={k} value={k}>
                          Retención por {NOMBRE_CONCEPTO[k].toLowerCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {tipo === 'gasto' && c.uso === 'libre' && <Tratamiento categoria={c} />}
              </div>
            ) : (
              <p className="text-sm">
                {cuentaDe(c.cuenta_id)}
                {c.concepto_retencion ? ` · Retención por ${NOMBRE_CONCEPTO[c.concepto_retencion].toLowerCase()}` : ''}
                {c.tratamiento === 'costo_indirecto'
                  ? ` · Costo de lo producido${c.tasa_por_unidad === null ? ' (sin cifra)' : `: ${formatoCosto(c.tasa_por_unidad)} por unidad`}`
                  : ''}
              </p>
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
          <CardDescription>
            La cuenta que recibe cada gasto registrado en Finanzas o en una compra, y qué retención le aplica cuando se compra a un
            proveedor (los ingredientes, empaques y equipos van siempre por «compras»). Insumos y Empaques ya no se registran como
            gasto suelto; su cuenta sigue sirviendo para los gastos de feria y los registros anteriores. Un gasto que hace parte de
            producir (por ejemplo la energía de la planta) puede llevarse como «Costo de lo producido»: necesita una cuenta de
            costos de producción (las que empiezan por 7) y una cifra en pesos por unidad producida, que se suma al costo de cada
            lote. Lo pagado de más o de menos frente a lo repartido queda como saldo de esa cuenta.
          </CardDescription>
        </CardHeader>
        <CardContent>{grupoCategorias('gasto')}</CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Inventario: insumos, empaques y producto terminado</CardTitle>
          <CardDescription>
            A qué cuenta de inventario entra lo que se registra en Compras y lo que se produce. Si un ingrediente o empaque debe ir a
            otra cuenta, se le pone la suya; los demás usan la general. Lo que ya está en existencia sale por la cuenta en la que
            entró, aunque después se cambie.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {(
              [
                ['inventario_insumos', 'Ingredientes (general)', mapa.data.inventario.insumos_cuenta_id],
                ['inventario_empaques', 'Empaques (general)', mapa.data.inventario.empaques_cuenta_id],
                ['inventario_productos', 'Producto terminado', mapa.data.inventario.productos_cuenta_id],
              ] as const
            ).map(([que, nombre, cuentaId]) => (
              <Renglon key={que} nombre={nombre} falta={cuentaId === null}>
                {edita ? (
                  <SelectorCuenta
                    id={`map-${que}`}
                    cuentas={cuentas.data}
                    valor={cuentaId}
                    alCambiar={(id) => id !== null && guardar(que, 0, id)}
                    clases={[1]}
                    etiqueta={`Cuenta de ${nombre}`}
                  />
                ) : (
                  <p className="text-sm">{cuentaDe(cuentaId)}</p>
                )}
              </Renglon>
            ))}
          </ul>
          <details className="mt-2 border-t border-border pt-3">
            <summary className="cursor-pointer text-sm font-medium">
              Poner una cuenta distinta a un ingrediente o empaque (
              {contar(mapa.data.inventario.insumos.filter((i) => i.cuenta_id !== null).length, 'con cuenta propia', 'con cuenta propia')})
            </summary>
            <ul className="divide-y divide-border">
            {mapa.data.inventario.insumos
              .filter((i) => i.activo || i.cuenta_id !== null)
              .map((i) => (
                <Renglon key={i.id} nombre={i.nombre} inactivo={!i.activo}>
                  {edita ? (
                    <SelectorCuenta
                      id={`map-insumo-${i.id}`}
                      cuentas={cuentas.data}
                      valor={i.cuenta_id}
                      alCambiar={(id) => guardar('insumo', i.id, id)}
                      clases={[1]}
                      permitirVacio
                      vacio="La general"
                      etiqueta={`Cuenta de inventario de ${i.nombre}`}
                    />
                  ) : (
                    <p className="text-sm">{i.cuenta_id === null ? 'La general' : cuentaDe(i.cuenta_id)}</p>
                  )}
                </Renglon>
              ))}
            </ul>
          </details>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Equipos</CardTitle>
          <CardDescription>A qué cuenta entran los equipos que se registran en Compras (congeladores, máquinas). No van al gasto ni al inventario.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            <Renglon nombre="Equipos comprados" falta={mapa.data.activos_cuenta_id === null}>
              {edita ? (
                <SelectorCuenta
                  id="map-activos"
                  cuentas={cuentas.data}
                  valor={mapa.data.activos_cuenta_id}
                  alCambiar={(id) => id !== null && guardar('activos', 0, id)}
                  clases={[1]}
                  etiqueta="Cuenta de los equipos comprados"
                />
              ) : (
                <p className="text-sm">{cuentaDe(mapa.data.activos_cuenta_id)}</p>
              )}
            </Renglon>
          </ul>
        </CardContent>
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
          <CardDescription>
            La cuenta de ingresos de cada producto cuando se vende y la cuenta de costo a la que va lo que costó producirlo. Sin
            cuenta de costo la venta se contabiliza igual; el costo espera en «Por contabilizar».
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {mapa.data.productos.map((p) => (
              <Renglon
                key={p.id}
                nombre={p.nombre}
                inactivo={!p.activo}
                falta={(p.cuenta_id === null || p.cuenta_costo_id === null) && p.activo}
              >
                {edita ? (
                  <div className="flex flex-col gap-1.5">
                    <SelectorCuenta
                      id={`map-prod-${p.id}`}
                      cuentas={cuentas.data}
                      valor={p.cuenta_id}
                      alCambiar={(id) => guardar('producto', p.id, id)}
                      clases={[4]}
                      permitirVacio
                      vacio="Ingresos: sin asignar"
                      etiqueta={`Cuenta de ingresos de ${p.nombre}`}
                    />
                    <SelectorCuenta
                      id={`map-prod-costo-${p.id}`}
                      cuentas={cuentas.data}
                      valor={p.cuenta_costo_id}
                      alCambiar={(id) => guardar('producto_costo', p.id, id)}
                      clases={[6]}
                      permitirVacio
                      vacio="Costo de ventas: sin asignar"
                      etiqueta={`Cuenta de costo de ventas de ${p.nombre}`}
                    />
                  </div>
                ) : (
                  <p className="text-sm">
                    Ingresos: {cuentaDe(p.cuenta_id)}
                    <br />
                    Costo: {cuentaDe(p.cuenta_costo_id)}
                  </p>
                )}
              </Renglon>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
