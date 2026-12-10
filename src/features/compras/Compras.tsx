import { ChevronRight, FileUp, Inbox, Paperclip, Plus, ShoppingBasket, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorPeriodo, rangoDe, type PeriodoExtendido, type Rango } from '@/components/SelectorPeriodo'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Pastillas } from '@/features/contabilidad/Pastillas'
import { usePerfil } from '@/lib/auth'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { esPendiente, textoAviso } from '@/lib/impuestos'
import { tienePermiso, veCompras } from '@/lib/permisos'
import { useCompras, useSaldosProveedores } from '@/lib/queries/compras'
import { usePorConfirmar, type VistaBandeja } from '@/lib/queries/correo'
import { coincide, contar } from '@/lib/texto'
import { BandejaCorreo } from './BandejaCorreo'
import { InsigniaPago } from './InsigniaPago'

type Vista = 'por_pagar' | 'pendientes' | 'todas' | VistaBandeja

const DE_LA_BANDEJA: readonly Vista[] = ['por_confirmar', 'rechazadas', 'otros_correos']

/** Las compras a proveedores: lo que se debe y todo lo comprado. */
export function Compras() {
  const perfil = usePerfil()
  const registra = tienePermiso(perfil.data, 'compras')
  const ve = veCompras(perfil.data)
  const [params] = useSearchParams()
  // Desde Inicio se llega directo a la bandeja.
  const [vista, setVista] = useState<Vista>(() => (params.get('ver') === 'por_confirmar' ? 'por_confirmar' : 'por_pagar'))
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState<Rango>(rangoDe('mes'))
  const [busqueda, setBusqueda] = useState('')

  const enBandeja = DE_LA_BANDEJA.includes(vista)
  const saldos = useSaldosProveedores()
  const compras = useCompras(vista === 'todas' ? rango : vista === 'pendientes' ? 'pendientes' : 'por_pagar', !enBandeja)
  const porConfirmar = usePorConfirmar(ve)
  const nPorConfirmar = porConfirmar.data ?? 0
  const deuda = (saldos.data ?? []).reduce((s, p) => s + p.saldo, 0)

  const filas = useMemo(
    () =>
      (compras.data ?? []).filter(
        (c) => !busqueda.trim() || coincide(c.proveedor, busqueda) || coincide(c.resumen, busqueda) || coincide(c.numero_soporte, busqueda),
      ),
    [compras.data, busqueda],
  )

  const botonRegistrar = registra && (
    <Button asChild>
      <Link to="/compras/nueva">
        <Plus data-icon="inline-start" />
        Registrar compra
      </Link>
    </Button>
  )

  return (
    <>
      <EncabezadoPagina
        titulo="Compras"
        descripcion="Lo que se le compra a los proveedores: entra al inventario y queda claro qué se debe."
        acciones={
          registra && (
            <>
              <Button asChild variant="outline">
                <Link to="/compras/nueva?factura=1" title="Cargar la factura electrónica del proveedor (XML o ZIP)">
                  <FileUp data-icon="inline-start" />
                  Cargar factura
                </Link>
              </Button>
              {botonRegistrar}
            </>
          )
        }
      />

      <div className="flex flex-col gap-4">
        {(saldos.data?.length ?? 0) > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Le debes a…</CardTitle>
              <CardDescription>
                En total {formatoPesos(deuda)} a {contar(saldos.data!.length, 'proveedor', 'proveedores')}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-border" aria-label="Por pagar a proveedores">
                {saldos.data!.map((s) => (
                  <li key={s.tercero_id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{s.nombre}</span>
                      <span className="block text-sm text-muted-foreground">{contar(s.compras_abiertas, 'compra')} sin pagar del todo</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{formatoPesos(s.saldo)}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {nPorConfirmar > 0 && vista !== 'por_confirmar' && (
          <Card aria-label="Facturas por correo">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Inbox className="size-5 text-primary" aria-hidden="true" />
                {nPorConfirmar === 1 ? 'Llegó una factura por correo' : `Llegaron ${nPorConfirmar} facturas por correo`}
              </CardTitle>
              <CardDescription>Ya están leídas: solo hay que revisarlas y guardarlas.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button type="button" variant="outline" onClick={() => setVista('por_confirmar')}>
                Verlas
              </Button>
            </CardContent>
          </Card>
        )}

        <Pastillas
          etiqueta="Qué compras ver"
          opciones={[
            ['por_pagar', 'Por pagar'],
            ['pendientes', 'Con pendientes'],
            ['todas', 'Todas'],
            ...(ve
              ? ([
                  ['por_confirmar', `Por confirmar (${nPorConfirmar})`],
                  ['rechazadas', 'Rechazadas'],
                  ['otros_correos', 'Otros correos'],
                ] as const)
              : []),
          ]}
          valor={vista}
          alCambiar={setVista}
        />
        {vista === 'todas' && (
          <SelectorPeriodo
            opciones={['mes', 'mes_anterior', 'semana', 'personalizado']}
            periodo={periodo}
            rango={rango}
            alCambiar={(p, r) => {
              setPeriodo(p)
              setRango(r)
            }}
          />
        )}
        {!enBandeja && <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar por proveedor, producto o número" />}

        {enBandeja ? (
          <BandejaCorreo vista={vista as VistaBandeja} registra={registra} />
        ) : compras.isPending ? (
          <ListaCargando />
        ) : compras.isError ? (
          <ErrorCarga error={compras.error} alReintentar={() => compras.refetch()} />
        ) : filas.length === 0 ? (
          <EstadoVacio
            icono={ShoppingBasket}
            titulo={
              busqueda.trim()
                ? 'Nada coincide con la búsqueda'
                : vista === 'por_pagar'
                  ? 'No le debes a ningún proveedor'
                  : vista === 'pendientes'
                    ? 'Ninguna compra tiene pendientes'
                    : 'Sin compras en este periodo'
            }
            descripcion={
              busqueda.trim()
                ? undefined
                : vista === 'por_pagar'
                  ? 'Las compras que queden debiendo aparecen aquí. En «Todas» están las demás.'
                  : vista === 'pendientes'
                    ? 'Aquí aparecen las compras a las que les falta algo: el RUT del proveedor, el documento soporte o revisar una retención.'
                    : 'Cambia el periodo o registra una compra.'
            }
            accion={!busqueda.trim() && botonRegistrar}
          />
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" aria-label="Compras">
            {filas.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/compras/${c.id}`}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium">{c.proveedor}</span>
                      <InsigniaPago compra={c} />
                      {c.tiene_soporte && <Paperclip className="size-4 text-muted-foreground" aria-label="Con soporte" />}
                    </span>
                    <span className="block truncate text-sm text-muted-foreground">
                      {[formatoFecha(c.fecha), c.resumen].filter(Boolean).join(' · ')}
                    </span>
                    {c.estado === 'registrada' && c.avisos.some(esPendiente) && (
                      <span className="flex items-start gap-1 text-sm text-warning">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>{c.avisos.filter(esPendiente).map((a) => textoAviso(a).titulo).join(' · ')}</span>
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-semibold tabular-nums">{formatoPesos(c.total)}</span>
                    {c.estado === 'registrada' && c.saldo > 0 && (
                      <span className="block text-sm text-warning tabular-nums">Por pagar: {formatoPesos(c.saldo)}</span>
                    )}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
