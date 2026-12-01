import { ChevronRight, Plus, Tag, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_TIPO_CLIENTE } from '@/lib/etiquetas'
import { esAdmin } from '@/lib/permisos'
import { reglasDelCliente, seSolapan } from '@/lib/precios'
import { useCatalogo } from '@/lib/queries/catalogo'
import { useClientes, useReglasPrecio } from '@/lib/queries/clientes'
import { coincide } from '@/lib/texto'
import type { ReglaPrecio } from '@/lib/tipos'
import { FilaRegla } from './FilaRegla'
import { FormularioCliente } from './FormularioCliente'
import { FormularioRegla } from './FormularioRegla'

export function Clientes() {
  const [params, setParams] = useSearchParams()
  const vista = params.get('vista') === 'precios' ? 'precios' : 'clientes'
  return (
    <>
      <EncabezadoPagina titulo="Clientes y precios" descripcion="Fichas de clientes y reglas de precio." />
      <Tabs value={vista} onValueChange={(v) => setParams(v === 'precios' ? { vista: v } : {}, { replace: true })}>
        <TabsList className="mb-4 w-full sm:w-auto">
          <TabsTrigger value="clientes" className="flex-1 sm:flex-none">
            Clientes
          </TabsTrigger>
          <TabsTrigger value="precios" className="flex-1 sm:flex-none">
            Reglas de precio
          </TabsTrigger>
        </TabsList>
        <TabsContent value="clientes">
          <ListaClientes />
        </TabsContent>
        <TabsContent value="precios">
          <ListaReglas />
        </TabsContent>
      </Tabs>
    </>
  )
}

function ListaClientes() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const clientes = useClientes()
  const reglas = useReglasPrecio()
  const [busqueda, setBusqueda] = useState('')
  const [creando, setCreando] = useState(false)

  if (clientes.isPending) return <ListaCargando />
  if (clientes.isError) return <ErrorCarga error={clientes.error} alReintentar={() => clientes.refetch()} />

  const visibles = clientes.data.filter((c) => coincide(`${c.nombre} ${c.contacto ?? ''} ${c.ciudad ?? ''}`, busqueda))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar cliente" />
        </div>
        {admin && (
          <Button onClick={() => setCreando(true)}>
            <Plus data-icon="inline-start" />
            Nuevo cliente
          </Button>
        )}
      </div>
      {clientes.data.length === 0 ? (
        <EstadoVacio icono={Users} titulo="Aún no hay clientes" descripcion="Registra los negocios a los que les vendes." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {visibles.map((c) => {
            const { propias, generales } = reglasDelCliente(reglas.data ?? [], c.id)
            const activas = propias.filter((r) => r.estado === 'activa').length
            const pendientes = propias.filter((r) => r.estado === 'pendiente_confirmar').length
            return (
              <li key={c.id}>
                <Link
                  to={`/clientes/${c.id}`}
                  className="block rounded-2xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <Card className="transition-colors hover:bg-muted/40">
                    <CardContent className="flex items-center gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="font-heading text-lg leading-tight">{c.nombre}</p>
                        <p className="text-sm text-muted-foreground">
                          {NOMBRE_TIPO_CLIENTE[c.tipo]}
                          {c.ciudad && ` · ${c.ciudad}`}
                          {c.telefono && ` · ${c.telefono}`}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={activas > 0 ? 'success' : generales.length > 0 ? 'info' : 'neutral'}>
                            {activas > 0
                              ? `${activas} ${activas === 1 ? 'precio' : 'precios'}`
                              : generales.length > 0
                                ? 'Precio general'
                                : 'Sin precio acordado'}
                          </Badge>
                          {pendientes > 0 && <Badge variant="warning">{pendientes} por confirmar</Badge>}
                          {!c.activo && <Badge variant="neutral">Inactivo</Badge>}
                        </div>
                      </div>
                      <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </CardContent>
                  </Card>
                </Link>
              </li>
            )
          })}
          {visibles.length === 0 && (
            <li className="py-8 text-center text-sm text-muted-foreground md:col-span-2">
              Ningún cliente coincide con “{busqueda}”.
            </li>
          )}
        </ul>
      )}
      <FormularioCliente abierta={creando} alCambiar={setCreando} />
    </div>
  )
}

function ListaReglas() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const reglas = useReglasPrecio()
  const clientes = useClientes()
  const catalogo = useCatalogo()
  const [editando, setEditando] = useState<ReglaPrecio | 'nueva' | null>(null)

  if (reglas.isPending) return <ListaCargando />
  if (reglas.isError) return <ErrorCarga error={reglas.error} alReintentar={() => reglas.refetch()} />

  const nombreProducto = (id: number | null) => {
    if (id === null) return 'Todos los productos'
    for (const p of catalogo.data ?? []) {
      const pr = p.presentaciones.find((x) => x.id === id)
      if (pr) return `${p.nombre} · ${pr.nombre}`
    }
    return 'Producto'
  }
  const conflicto = (r: ReglaPrecio) => reglas.data.some((o) => seSolapan(r, o))
  const fila = (r: ReglaPrecio) => (
    <FilaRegla
      key={r.id}
      regla={r}
      producto={nombreProducto(r.presentacion_id)}
      conflicto={conflicto(r)}
      alEditar={admin ? () => setEditando(r) : undefined}
    />
  )

  const pendientes = reglas.data.filter((r) => r.estado === 'pendiente_confirmar')
  const generales = reglas.data.filter((r) => r.cliente_id === null && r.estado !== 'pendiente_confirmar')
  const porCliente = (clientes.data ?? [])
    .map((c) => ({ cliente: c, reglas: reglas.data.filter((r) => r.cliente_id === c.id && r.estado !== 'pendiente_confirmar') }))
    .filter((g) => g.reglas.length > 0)

  return (
    <div className="flex flex-col gap-4">
      {admin && (
        <Button className="self-start" onClick={() => setEditando('nueva')}>
          <Plus data-icon="inline-start" />
          Nueva regla
        </Button>
      )}
      {reglas.data.length === 0 && <EstadoVacio icono={Tag} titulo="Aún no hay reglas de precio" />}
      {pendientes.length > 0 && (
        <Grupo titulo="Por confirmar" descripcion="No se aplican en ningún pedido hasta que se confirmen.">
          {pendientes.map(fila)}
        </Grupo>
      )}
      {generales.length > 0 && (
        <Grupo titulo="Generales" descripcion="Ferias, eventos y precios para todos los mayoristas.">
          {generales.map(fila)}
        </Grupo>
      )}
      {porCliente.map(({ cliente, reglas: rs }) => (
        <Grupo key={cliente.id} titulo={cliente.nombre} enlace={`/clientes/${cliente.id}`}>
          {rs.map(fila)}
        </Grupo>
      ))}
      <FormularioRegla
        abierta={editando !== null}
        alCambiar={(v) => !v && setEditando(null)}
        regla={editando === 'nueva' || editando === null ? undefined : editando}
      />
    </div>
  )
}

function Grupo({
  titulo,
  descripcion,
  enlace,
  children,
}: {
  titulo: string
  descripcion?: string
  enlace?: string
  children: React.ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {enlace ? (
            <Link to={enlace} className="underline-offset-4 hover:underline">
              {titulo}
            </Link>
          ) : (
            titulo
          )}
        </CardTitle>
        {descripcion && <CardDescription>{descripcion}</CardDescription>}
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border rounded-xl border border-border">{children}</ul>
      </CardContent>
    </Card>
  )
}
