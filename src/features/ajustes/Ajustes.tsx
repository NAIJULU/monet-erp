import { ChevronRight, Plus, Smartphone, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/lib/auth'
import { formatoFechaHora } from '@/lib/formato'
import { baseLocal } from '@/lib/offline/db'
import { useCola, usePaquetes } from '@/lib/offline/hooks'
import { useAjustesNegocio, useGuardarAjustesNegocio, useGuardarCatalogo, type AjustesNegocio } from '@/lib/queries/ajustes'
import { useEstadosPedido } from '@/lib/queries/clientes'
import { useCategorias, useMetodosPago } from '@/lib/queries/finanzas'
import { textoONulo } from '@/lib/texto'
import type { EstadoPedido } from '@/lib/tipos'
import { Usuarios } from './Usuarios'

const VISTAS = ['usuarios', 'negocio', 'configuracion', 'dispositivo'] as const

export function Ajustes() {
  const [params, setParams] = useSearchParams()
  const vista = (VISTAS as readonly string[]).includes(params.get('vista') ?? '') ? params.get('vista')! : 'usuarios'
  return (
    <>
      <EncabezadoPagina titulo="Ajustes" descripcion="Cuentas, datos del negocio y configuración." />
      <Tabs value={vista} onValueChange={(v) => setParams(v === 'usuarios' ? {} : { vista: v }, { replace: true })}>
        <TabsList className="mb-4 w-full overflow-x-auto scrollbar-none sm:w-auto">
          <TabsTrigger value="usuarios">Usuarios</TabsTrigger>
          <TabsTrigger value="negocio">Negocio</TabsTrigger>
          <TabsTrigger value="configuracion">Configuración</TabsTrigger>
          <TabsTrigger value="dispositivo">Este dispositivo</TabsTrigger>
        </TabsList>
        <TabsContent value="usuarios">
          <Usuarios />
        </TabsContent>
        <TabsContent value="negocio">
          <DatosNegocio />
        </TabsContent>
        <TabsContent value="configuracion" className="flex flex-col gap-4">
          <EstadosPedido />
          <Categorias />
          <Metodos />
        </TabsContent>
        <TabsContent value="dispositivo">
          <EsteDispositivo />
        </TabsContent>
      </Tabs>
    </>
  )
}

/* --------------------------------- Negocio -------------------------------- */

function DatosNegocio() {
  const ajustes = useAjustesNegocio()
  const guardar = useGuardarAjustesNegocio()
  const [d, setD] = useState<AjustesNegocio>({ nombre: '', nit: null, telefono: null, correo: null, ciudad: null, nota_costos: null })
  useEffect(() => {
    if (ajustes.data) setD(ajustes.data)
  }, [ajustes.data])
  if (ajustes.isPending) return <ListaCargando />
  if (ajustes.isError) return <ErrorCarga error={ajustes.error} alReintentar={() => ajustes.refetch()} />
  const campo = (k: keyof AjustesNegocio) => ({ value: d[k] ?? '', onChange: (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value }) })
  return (
    <Card>
      <CardContent>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (!d.nombre.trim()) return toast.error('Escribe el nombre del negocio.')
            guardar.mutate(
              {
                nombre: d.nombre.trim(),
                nit: textoONulo(d.nit),
                telefono: textoONulo(d.telefono),
                correo: textoONulo(d.correo),
                ciudad: textoONulo(d.ciudad),
                nota_costos: textoONulo(d.nota_costos),
              },
              { onSuccess: () => toast.success('Datos del negocio guardados.') },
            )
          }}
        >
          <FieldGroup>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ng-nombre">Nombre</FieldLabel>
                <Input id="ng-nombre" {...campo('nombre')} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ng-nit">NIT (opcional)</FieldLabel>
                <Input id="ng-nit" {...campo('nit')} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ng-telefono">Teléfono</FieldLabel>
                <Input id="ng-telefono" type="tel" inputMode="tel" {...campo('telefono')} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ng-correo">Correo</FieldLabel>
                <Input id="ng-correo" type="email" inputMode="email" {...campo('correo')} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ng-ciudad">Ciudad</FieldLabel>
                <Input id="ng-ciudad" {...campo('ciudad')} />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="ng-nota">Cómo se interpretan los costos</FieldLabel>
              <Textarea id="ng-nota" rows={3} {...campo('nota_costos')} />
              <FieldDescription>Nota interna de referencia (por ejemplo, qué mano de obra no está costeada).</FieldDescription>
            </Field>
            <p className="text-sm text-muted-foreground">Moneda: pesos colombianos (COP) · Zona horaria: America/Bogota.</p>
            <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => ajustes.data && setD(ajustes.data)} textoGuardar="Guardar" />
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}

/* ---------------------------- Catálogos editables -------------------------- */

const COLORES: { valor: EstadoPedido['color']; nombre: string }[] = [
  { valor: 'info', nombre: 'Azul' },
  { valor: 'primary', nombre: 'Verde oscuro' },
  { valor: 'warning', nombre: 'Ámbar' },
  { valor: 'success', nombre: 'Verde' },
  { valor: 'neutral', nombre: 'Gris' },
  { valor: 'danger', nombre: 'Rojo' },
]

/** Código interno a partir del nombre: "En producción" → "en_produccion". */
function codigoDe(nombre: string) {
  return nombre
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_|_$/g, '')
}

function Lista<T>({ titulo, descripcion, filas, alAgregar, render }: { titulo: string; descripcion: string; filas: T[]; alAgregar: () => void; render: (f: T) => React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{titulo}</CardTitle>
        <CardDescription>{descripcion}</CardDescription>
        <CardAction>
          <Button size="sm" variant="outline" onClick={alAgregar}>
            <Plus data-icon="inline-start" />
            Agregar
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border rounded-xl border border-border">{filas.map(render)}</ul>
      </CardContent>
    </Card>
  )
}

function Fila({ texto, detalle, inactivo, alEditar }: { texto: string; detalle?: React.ReactNode; inactivo?: boolean; alEditar: () => void }) {
  return (
    <li>
      <button type="button" onClick={alEditar} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">
            <span className="sr-only">Editar </span>
            {texto}
          </span>
          {detalle && <span className="block text-sm text-muted-foreground">{detalle}</span>}
        </span>
        {inactivo && <Badge variant="neutral">Inactivo</Badge>}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  )
}

function EstadosPedido() {
  const estados = useEstadosPedido()
  const guardar = useGuardarCatalogo('estados_pedido', 'codigo')
  const [editando, setEditando] = useState<EstadoPedido | 'nuevo' | null>(null)
  const [f, setF] = useState<EstadoPedido>({ codigo: '', nombre: '', orden: 0, color: 'neutral', es_final: false, activo: true })
  const [descuenta, setDescuenta] = useState(false)

  useEffect(() => {
    if (editando === null) return
    const e = editando === 'nuevo' ? null : editando
    setF(e ?? { codigo: '', nombre: '', orden: ((estados.data ?? []).reduce((m, x) => Math.max(m, x.orden), 0) || 0) + 10, color: 'neutral', es_final: false, activo: true })
    setDescuenta(e?.descuenta_inventario ?? false)
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editando])

  if (estados.isPending) return <ListaCargando filas={1} />
  const nuevo = editando === 'nuevo'
  return (
    <>
      <Lista
        titulo="Estados de pedido"
        descripcion="En este orden aparecen como pasos del pedido. El que descuenta inventario es el de la entrega."
        filas={estados.data ?? []}
        alAgregar={() => setEditando('nuevo')}
        render={(e) => (
          <Fila
            key={e.codigo}
            texto={e.nombre}
            detalle={[`Orden ${e.orden}`, e.es_final ? 'cierra el pedido' : null, e.descuenta_inventario ? 'descuenta inventario' : null].filter(Boolean).join(' · ')}
            inactivo={!e.activo}
            alEditar={() => setEditando(e)}
          />
        )}
      />
      <HojaFormulario abierta={editando !== null} alCambiar={(v) => !v && setEditando(null)} titulo={nuevo ? 'Nuevo estado' : `Editar ${f.nombre}`}>
        <form
          noValidate
          onSubmit={(ev) => {
            ev.preventDefault()
            const codigo = nuevo ? codigoDe(f.nombre) : f.codigo
            if (!f.nombre.trim() || !codigo) return toast.error('Escribe el nombre del estado.')
            guardar.mutate(
              { nuevo, fila: { codigo, nombre: f.nombre.trim(), orden: f.orden, color: f.color, es_final: f.es_final, descuenta_inventario: descuenta, activo: f.activo } },
              { onSuccess: () => (toast.success('Estado guardado.'), setEditando(null)) },
            )
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="es-nombre">Nombre</FieldLabel>
              <Input id="es-nombre" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} />
              {nuevo && f.nombre && <FieldDescription>Código interno: {codigoDe(f.nombre) || '—'}</FieldDescription>}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel htmlFor="es-orden">Orden</FieldLabel>
                <CampoCantidad id="es-orden" decimales={0} valor={f.orden} alCambiar={(v) => setF({ ...f, orden: v ?? 0 })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="es-color">Color</FieldLabel>
                <Select value={f.color} onValueChange={(v) => setF({ ...f, color: v as EstadoPedido['color'] })}>
                  <SelectTrigger id="es-color" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COLORES.map((c) => (
                      <SelectItem key={c.valor} value={c.valor}>
                        {c.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field orientation="horizontal">
              <Switch id="es-final" checked={f.es_final} onCheckedChange={(v) => setF({ ...f, es_final: v })} />
              <FieldLabel htmlFor="es-final">Cierra el pedido (ya no se cambian productos ni precios)</FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <Switch id="es-descuenta" checked={descuenta} onCheckedChange={setDescuenta} />
              <FieldLabel htmlFor="es-descuenta">Descuenta el producto del inventario (entrega)</FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <Switch id="es-activo" checked={f.activo} onCheckedChange={(v) => setF({ ...f, activo: v })} />
              <FieldLabel htmlFor="es-activo">Activo</FieldLabel>
            </Field>
            <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => setEditando(null)} />
          </FieldGroup>
        </form>
      </HojaFormulario>
    </>
  )
}

function Categorias() {
  const categorias = useCategorias()
  const guardar = useGuardarCatalogo('categorias_finanzas', 'id')
  const [editando, setEditando] = useState<{ id?: number; nombre: string; tipo: 'ingreso' | 'gasto'; activo: boolean } | null>(null)
  if (categorias.isPending) return <ListaCargando filas={1} />
  return (
    <>
      <Lista
        titulo="Categorías de ingresos y gastos"
        descripcion="Las inactivas no se ofrecen al registrar, pero se conservan en los registros anteriores."
        filas={categorias.data ?? []}
        alAgregar={() => setEditando({ nombre: '', tipo: 'gasto', activo: true })}
        render={(c) => <Fila key={c.id} texto={c.nombre} detalle={c.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'} inactivo={!c.activo} alEditar={() => setEditando(c)} />}
      />
      <HojaFormulario abierta={editando !== null} alCambiar={(v) => !v && setEditando(null)} titulo={editando?.id ? 'Editar categoría' : 'Nueva categoría'}>
        {editando && (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (!editando.nombre.trim()) return toast.error('Escribe el nombre.')
              guardar.mutate(
                { nuevo: !editando.id, fila: { ...editando, nombre: editando.nombre.trim() } },
                { onSuccess: () => (toast.success('Categoría guardada.'), setEditando(null)) },
              )
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="ct-nombre">Nombre</FieldLabel>
                <Input id="ct-nombre" value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ct-tipo">Tipo</FieldLabel>
                <Select value={editando.tipo} onValueChange={(v) => setEditando({ ...editando, tipo: v as 'ingreso' | 'gasto' })} disabled={Boolean(editando.id)}>
                  <SelectTrigger id="ct-tipo" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ingreso">Ingreso</SelectItem>
                    <SelectItem value="gasto">Gasto</SelectItem>
                  </SelectContent>
                </Select>
                {editando.id && <FieldDescription>El tipo no se cambia para no desordenar registros anteriores.</FieldDescription>}
              </Field>
              <Field orientation="horizontal">
                <Switch id="ct-activo" checked={editando.activo} onCheckedChange={(v) => setEditando({ ...editando, activo: v })} />
                <FieldLabel htmlFor="ct-activo">Activa</FieldLabel>
              </Field>
              <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => setEditando(null)} />
            </FieldGroup>
          </form>
        )}
      </HojaFormulario>
    </>
  )
}

function Metodos() {
  const metodos = useMetodosPago()
  const guardar = useGuardarCatalogo('metodos_pago', 'id')
  const [editando, setEditando] = useState<{ id?: number; nombre: string; orden: number; activo: boolean } | null>(null)
  if (metodos.isPending) return <ListaCargando filas={1} />
  return (
    <>
      <Lista
        titulo="Métodos de pago"
        descripcion="En este orden aparecen al vender y al registrar ingresos o gastos."
        filas={metodos.data ?? []}
        alAgregar={() => setEditando({ nombre: '', orden: ((metodos.data ?? []).reduce((m, x) => Math.max(m, x.orden), 0) || 0) + 10, activo: true })}
        render={(m) => <Fila key={m.id} texto={m.nombre} detalle={`Orden ${m.orden}`} inactivo={!m.activo} alEditar={() => setEditando(m)} />}
      />
      <HojaFormulario abierta={editando !== null} alCambiar={(v) => !v && setEditando(null)} titulo={editando?.id ? 'Editar método de pago' : 'Nuevo método de pago'}>
        {editando && (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (!editando.nombre.trim()) return toast.error('Escribe el nombre.')
              guardar.mutate(
                { nuevo: !editando.id, fila: { ...editando, nombre: editando.nombre.trim() } },
                { onSuccess: () => (toast.success('Método de pago guardado.'), setEditando(null)) },
              )
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="mp-nombre">Nombre</FieldLabel>
                <Input id="mp-nombre" value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="mp-orden">Orden</FieldLabel>
                <CampoCantidad id="mp-orden" decimales={0} valor={editando.orden} alCambiar={(v) => setEditando({ ...editando, orden: v ?? 0 })} />
              </Field>
              <Field orientation="horizontal">
                <Switch id="mp-activo" checked={editando.activo} onCheckedChange={(v) => setEditando({ ...editando, activo: v })} />
                <FieldLabel htmlFor="mp-activo">Activo</FieldLabel>
              </Field>
              <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => setEditando(null)} />
            </FieldGroup>
          </form>
        )}
      </HojaFormulario>
    </>
  )
}

/* ------------------------------ Este dispositivo --------------------------- */

function EsteDispositivo() {
  const { sesion } = useAuth()
  const paquetes = usePaquetes(sesion?.user.id)
  const cola = useCola(sesion?.user.id)
  const [quitando, setQuitando] = useState<number | null>(null)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Smartphone className="size-5 text-primary" aria-hidden="true" />
          Datos guardados en este dispositivo
        </CardTitle>
        <CardDescription>Eventos preparados para vender sin señal y registros que aún no llegan al servidor.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm">
          Registros sin enviar: <strong>{cola.length}</strong>
          {cola.length > 0 && <span className="text-muted-foreground"> · revísalos en Ferias antes de borrar datos del navegador.</span>}
        </p>
        {paquetes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay eventos preparados en este dispositivo.</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {paquetes.map((p) => {
              const pendientes = cola.filter((i) => i.eventoId === p.eventoId).length
              return (
                <li key={p.clave} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span>
                    <span className="block font-medium">{p.evento.nombre}</span>
                    <span className="text-muted-foreground">Preparado {formatoFechaHora(p.preparadoEn)}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pendientes > 0}
                    title={pendientes > 0 ? 'Tiene registros sin enviar' : undefined}
                    onClick={() => setQuitando(p.eventoId)}
                  >
                    <Trash2 data-icon="inline-start" />
                    Quitar
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
      <ConfirmarAccion
        abierta={quitando !== null}
        alCambiar={(v) => !v && setQuitando(null)}
        titulo="¿Quitar este evento del dispositivo?"
        descripcion="Solo se borra la copia local; los datos del servidor no cambian. Para vender sin señal tendrás que prepararlo otra vez."
        textoConfirmar="Quitar"
        alConfirmar={async () => {
          if (quitando !== null && sesion) await baseLocal.paquetes.delete(`${sesion.user.id}:${quitando}`)
          toast.success('Evento quitado de este dispositivo.')
          setQuitando(null)
        }}
      />
    </Card>
  )
}

