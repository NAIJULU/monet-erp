import { ArrowLeft, ClipboardList, Mail, MapPin, Pencil, Phone, Plus, SearchX, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { CampoCantidad } from '@/components/CamposNumericos'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_TIPO_CLIENTE } from '@/lib/etiquetas'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { esAdmin } from '@/lib/permisos'
import { precioAplicable, reglasDelCliente, seSolapan } from '@/lib/precios'
import { useCatalogo } from '@/lib/queries/catalogo'
import { useClientes, useEstadosPedido, usePedidosCliente, useReglasPrecio } from '@/lib/queries/clientes'
import type { Cliente, ReglaPrecio } from '@/lib/tipos'
import { FilaRegla } from './FilaRegla'
import { FormularioCliente } from './FormularioCliente'
import { FormularioRegla } from './FormularioRegla'
import { NotasInternas } from './NotasInternas'

export function DetalleCliente() {
  const { clienteId } = useParams()
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const clientes = useClientes()
  const [editando, setEditando] = useState(false)

  if (clientes.isPending) return <ListaCargando />
  if (clientes.isError) return <ErrorCarga error={clientes.error} alReintentar={() => clientes.refetch()} />
  const cliente = clientes.data.find((c) => String(c.id) === clienteId)
  if (!cliente) {
    return (
      <EstadoVacio
        icono={SearchX}
        titulo="No encontramos este cliente"
        accion={
          <Button asChild>
            <Link to="/clientes">Ver clientes</Link>
          </Button>
        }
      />
    )
  }

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/clientes">
          <ArrowLeft data-icon="inline-start" />
          Clientes
        </Link>
      </Button>
      <EncabezadoPagina
        titulo={cliente.nombre}
        descripcion={
          <span className="flex flex-wrap items-center gap-2">
            {NOMBRE_TIPO_CLIENTE[cliente.tipo]}
            {!cliente.activo && <Badge variant="neutral">Inactivo</Badge>}
          </span>
        }
        acciones={
          admin ? (
            <Button variant="outline" onClick={() => setEditando(true)}>
              <Pencil data-icon="inline-start" />
              Editar
            </Button>
          ) : undefined
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <TarjetaContacto cliente={cliente} />
          <TarjetaPrecios cliente={cliente} admin={admin} />
        </div>
        <div className="flex flex-col gap-4">
          {admin && <NotasInternas entidad="cliente" entidadId={cliente.id} />}
          <TarjetaHistorial clienteId={cliente.id} />
        </div>
      </div>
      {admin && <FormularioCliente abierta={editando} alCambiar={setEditando} cliente={cliente} />}
    </>
  )
}

function TarjetaContacto({ cliente }: { cliente: Cliente }) {
  const vacio = !cliente.contacto && !cliente.telefono && !cliente.correo && !cliente.direccion
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Contacto</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {vacio && <p className="text-muted-foreground">Sin datos de contacto todavía.</p>}
        {cliente.contacto && (
          <p className="flex items-center gap-2">
            <UserRound className="size-4 text-muted-foreground" aria-hidden="true" /> {cliente.contacto}
          </p>
        )}
        {cliente.telefono && (
          <a className="flex min-h-11 items-center gap-2 font-medium text-primary" href={`tel:${cliente.telefono.replace(/\s/g, '')}`}>
            <Phone className="size-4" aria-hidden="true" /> {cliente.telefono}
          </a>
        )}
        {cliente.correo && (
          <a className="flex min-h-11 items-center gap-2 font-medium text-primary" href={`mailto:${cliente.correo}`}>
            <Mail className="size-4" aria-hidden="true" /> {cliente.correo}
          </a>
        )}
        {(cliente.direccion || cliente.ciudad) && (
          <p className="flex items-center gap-2">
            <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
            {[cliente.direccion, cliente.ciudad].filter(Boolean).join(', ')}
          </p>
        )}
        <div className="rounded-xl bg-secondary/60 p-3">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Condiciones comerciales (el cliente las ve en su portal)</p>
          <p className="whitespace-pre-wrap">{cliente.condiciones ?? 'Sin condiciones registradas.'}</p>
        </div>
      </CardContent>
    </Card>
  )
}

function TarjetaPrecios({ cliente, admin }: { cliente: Cliente; admin: boolean }) {
  const reglas = useReglasPrecio()
  const catalogo = useCatalogo()
  const [editando, setEditando] = useState<ReglaPrecio | 'nueva' | null>(null)
  const [cantidad, setCantidad] = useState<number | null>(10)
  const presentaciones = (catalogo.data ?? []).flatMap((p) =>
    p.presentaciones.filter((pr) => pr.activo).map((pr) => ({ id: pr.id, nombre: `${p.nombre} · ${pr.nombre}` })),
  )
  const [presentacionId, setPresentacionId] = useState<number | null>(null)
  const elegida = presentacionId ?? presentaciones[0]?.id ?? null

  const { propias, generales } = reglasDelCliente(reglas.data ?? [], cliente.id)
  const nombreProducto = (id: number | null) =>
    id === null ? 'Todos los productos' : (presentaciones.find((p) => p.id === id)?.nombre ?? 'Producto')
  const listaReglas = (lista: ReglaPrecio[]) => (
    <ul className="divide-y divide-border rounded-xl border border-border">
      {lista.map((r) => (
        <FilaRegla
          key={r.id}
          regla={r}
          producto={nombreProducto(r.presentacion_id)}
          conflicto={(reglas.data ?? []).some((o) => seSolapan(r, o))}
          alEditar={admin ? () => setEditando(r) : undefined}
        />
      ))}
    </ul>
  )
  const simulada =
    cantidad && cantidad > 0 && elegida !== null
      ? precioAplicable(reglas.data ?? [], { clienteId: cliente.id, presentacionId: elegida, cantidad, canal: 'mayorista' })
      : undefined

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Precios</CardTitle>
        <CardDescription>Se aplican solos en los pedidos si están activos y son automáticos.</CardDescription>
        {admin && (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => setEditando('nueva')}>
              <Plus data-icon="inline-start" />
              Regla
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {reglas.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : propias.length === 0 && generales.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin precio acordado: cada pedido necesitará precio manual.</p>
        ) : (
          <>
            {propias.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin precio propio: se usan los precios para todos los mayoristas.</p>
            ) : (
              listaReglas(propias)
            )}
            {generales.length > 0 && (
              <div className="flex flex-col gap-2">
                <div>
                  <p className="text-sm font-medium">Para todos los mayoristas</p>
                  <p className="text-sm text-muted-foreground">
                    Aplican cuando el cliente no tiene un precio propio para ese producto y cantidad. El cliente también los ve en
                    su portal.
                  </p>
                </div>
                {listaReglas(generales)}
              </div>
            )}
          </>
        )}

        {presentaciones.length > 0 && (
          <div className="rounded-xl border border-dashed border-border p-3">
            <p className="mb-2 text-sm font-medium">¿Cuánto pagaría?</p>
            <div className="grid grid-cols-[1fr_7rem] gap-2">
              <div>
                <Label htmlFor="sim-producto" className="sr-only">
                  Producto
                </Label>
                <Select value={elegida === null ? undefined : String(elegida)} onValueChange={(v) => setPresentacionId(Number(v))}>
                  <SelectTrigger id="sim-producto" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {presentaciones.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        {p.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="sim-cantidad" className="sr-only">
                  Unidades
                </Label>
                <CampoCantidad id="sim-cantidad" decimales={0} valor={cantidad} alCambiar={setCantidad} sufijo="und" />
              </div>
            </div>
            <p className="mt-2 text-sm" aria-live="polite">
              {simulada === undefined
                ? 'Escribe una cantidad.'
                : simulada === null
                  ? 'Sin precio acordado para esa cantidad: se pedirá precio manual.'
                  : (
                    <>
                      <strong className="tabular-nums">{formatoPesos(simulada.precio_unitario)}</strong> por unidad ·{' '}
                      total <strong className="tabular-nums">{formatoPesos((simulada.precio_unitario ?? 0) * (cantidad ?? 0))}</strong>
                      <span className="block text-muted-foreground">Regla: {simulada.nombre}</span>
                    </>
                  )}
            </p>
          </div>
        )}
      </CardContent>
      {admin && (
        <FormularioRegla
          abierta={editando !== null}
          alCambiar={(v) => !v && setEditando(null)}
          regla={editando === 'nueva' || editando === null ? undefined : editando}
          clienteFijo={editando === 'nueva' ? cliente.id : undefined}
        />
      )}
    </Card>
  )
}

const VARIANTE_ESTADO: Record<string, 'info' | 'warning' | 'success' | 'danger' | 'neutral' | 'default'> = {
  info: 'info',
  warning: 'warning',
  success: 'success',
  danger: 'danger',
  neutral: 'neutral',
  primary: 'default',
}

function TarjetaHistorial({ clienteId }: { clienteId: number }) {
  const pedidos = usePedidosCliente(clienteId)
  const estados = useEstadosPedido()
  const estado = (codigo: string) => estados.data?.find((e) => e.codigo === codigo)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Historial de pedidos</CardTitle>
        <CardDescription>Los 20 más recientes.</CardDescription>
        <CardAction>
          <Button asChild size="sm">
            <Link to={`/pedidos/nuevo?cliente=${clienteId}`}>
              <Plus data-icon="inline-start" />
              Pedido
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {pedidos.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : pedidos.isError ? (
          <ErrorCarga error={pedidos.error} alReintentar={() => pedidos.refetch()} />
        ) : pedidos.data.length === 0 ? (
          <EstadoVacio icono={ClipboardList} titulo="Sin pedidos todavía" className="py-6" />
        ) : (
          <ul className="divide-y divide-border">
            {pedidos.data.map((p) => {
              const e = estado(p.estado)
              return (
                <li key={p.id}>
                  <Link
                    to={`/pedidos/${p.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg px-1 py-2.5 text-sm hover:bg-muted/50"
                  >
                  <div>
                    <p className="font-medium">
                      Pedido #{p.id} {p.origen === 'portal' && <span className="text-muted-foreground">· portal</span>}
                    </p>
                    <p className="text-muted-foreground">
                      {formatoFecha(p.fecha_pedido)}
                      {p.fecha_solicitada && ` · para ${formatoFecha(p.fecha_solicitada)}`}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">
                      {formatoPesos(p.total)}
                      {p.precio_pendiente && <span className="block text-xs font-normal text-warning">+ precio por confirmar</span>}
                    </p>
                    <Badge variant={VARIANTE_ESTADO[e?.color ?? 'neutral']}>{e?.nombre ?? p.estado}</Badge>
                  </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
