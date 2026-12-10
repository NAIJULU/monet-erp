import { ChevronRight, MailPlus, Send } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { NOMBRE_ROL, type Perfil, type Permiso, type Rol } from '@/lib/permisos'
import { useActualizarPerfil, useInvitarUsuario, usePerfiles, useReenviarAcceso } from '@/lib/queries/ajustes'
import { useClientes } from '@/lib/queries/clientes'

const PERMISOS: { clave: Permiso; etiqueta: string; detalle: string }[] = [
  { clave: 'pedidos', etiqueta: 'Pedidos', detalle: 'Registrar pedidos y ver clientes y sus precios' },
  { clave: 'produccion', etiqueta: 'Producción', detalle: 'Registrar producción (ve cantidades de receta, no costos)' },
  { clave: 'inventario', etiqueta: 'Inventario', detalle: 'Mermas y ajustes (lo comprado entra por Compras)' },
  { clave: 'compras', etiqueta: 'Compras', detalle: 'Registrar compras a proveedores y sus pagos; ve todas las compras' },
  { clave: 'finanzas', etiqueta: 'Ingresos y gastos', detalle: 'Registrar; solo ve lo que registra' },
  { clave: 'ferias', etiqueta: 'Ferias', detalle: 'Vender y registrar gastos en eventos' },
  { clave: 'contabilidad', etiqueta: 'Contabilidad', detalle: 'Ver los libros y cambiar el catálogo de cuentas, la matriz y los asientos' },
]

type Permisos = Record<Permiso, boolean>
const sinPermisos = (): Permisos => ({ pedidos: false, produccion: false, inventario: false, finanzas: false, ferias: false, contabilidad: false, compras: false })

export function Usuarios() {
  const perfiles = usePerfiles()
  const clientes = useClientes()
  const [editando, setEditando] = useState<Perfil | null>(null)
  const [invitando, setInvitando] = useState(false)
  if (perfiles.isPending) return <ListaCargando />
  if (perfiles.isError) return <ErrorCarga error={perfiles.error} alReintentar={() => perfiles.refetch()} />
  const cliente = (id: number | null) => clientes.data?.find((c) => c.id === id)?.nombre

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">El registro público está cerrado: las cuentas se crean por invitación.</p>
        <Button onClick={() => setInvitando(true)}>
          <MailPlus data-icon="inline-start" />
          Invitar usuario
        </Button>
      </div>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {perfiles.data.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => setEditando(p)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">
                  <span className="sr-only">Editar </span>
                  {p.nombre || 'Sin nombre'}
                </p>
                <p className="truncate text-sm text-muted-foreground">{p.correo}</p>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant={p.rol === 'admin' ? 'default' : 'neutral'}>{NOMBRE_ROL[p.rol]}</Badge>
                  {!p.activo && <Badge variant="danger">Inactiva</Badge>}
                  {p.rol === 'mayorista' && <Badge variant="outline">{cliente(p.cliente_id) ?? 'Sin cliente vinculado'}</Badge>}
                  {p.rol === 'operador' &&
                    PERMISOS.filter((x) => p[`perm_${x.clave}`]).map((x) => (
                      <Badge key={x.clave} variant="success">
                        {x.etiqueta}
                      </Badge>
                    ))}
                </div>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <FormularioUsuario perfil={editando} alCerrar={() => setEditando(null)} />
      <FormularioInvitacion abierta={invitando} alCambiar={setInvitando} />
    </div>
  )
}

function CamposRol({
  rol,
  setRol,
  clienteId,
  setClienteId,
  permisos,
  setPermisos,
  error,
}: {
  rol: Rol
  setRol: (r: Rol) => void
  clienteId: number | null
  setClienteId: (n: number | null) => void
  permisos: Permisos
  setPermisos: (p: Permisos) => void
  error?: string
}) {
  const clientes = useClientes()
  return (
    <>
      <Field>
        <FieldLabel htmlFor="us-rol">Rol</FieldLabel>
        <Select value={rol} onValueChange={(v) => setRol(v as Rol)}>
          <SelectTrigger id="us-rol" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(NOMBRE_ROL) as Rol[]).map((r) => (
              <SelectItem key={r} value={r}>
                {NOMBRE_ROL[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>
          {rol === 'admin'
            ? 'Ve todo: costos, márgenes, finanzas, notas internas y cuentas.'
            : rol === 'mayorista'
              ? 'Solo ve su ficha, sus precios y sus pedidos.'
              : rol === 'contador'
                ? 'Solo lee y exporta la contabilidad (libros, balance de prueba, auxiliares). No registra ni cambia nada.'
                : 'Ve solo lo que le habilites abajo; nunca costos, márgenes ni notas de clientes.'}
        </FieldDescription>
      </Field>
      {rol === 'mayorista' && (
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="us-cliente">Cliente</FieldLabel>
          <Select value={clienteId === null ? undefined : String(clienteId)} onValueChange={(v) => setClienteId(Number(v))}>
            <SelectTrigger id="us-cliente" className="w-full">
              <SelectValue placeholder="Elige el cliente" />
            </SelectTrigger>
            <SelectContent>
              {(clientes.data ?? []).map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>
                  {c.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {error && <FieldError>{error}</FieldError>}
        </Field>
      )}
      {rol === 'operador' && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Permisos</legend>
          {PERMISOS.map((p) => (
            <div key={p.clave} className="flex items-start gap-3 rounded-xl border border-border p-3">
              <Checkbox
                id={`perm-${p.clave}`}
                checked={permisos[p.clave]}
                onCheckedChange={(v) => setPermisos({ ...permisos, [p.clave]: v === true })}
              />
              <Label htmlFor={`perm-${p.clave}`} className="flex flex-col items-start gap-0.5">
                <span>{p.etiqueta}</span>
                <span className="text-xs font-normal text-muted-foreground">{p.detalle}</span>
              </Label>
            </div>
          ))}
        </fieldset>
      )}
    </>
  )
}

function FormularioUsuario({ perfil, alCerrar }: { perfil: Perfil | null; alCerrar: () => void }) {
  const { sesion } = useAuth()
  const actualizar = useActualizarPerfil()
  const reenviar = useReenviarAcceso()
  const [nombre, setNombre] = useState('')
  const [rol, setRol] = useState<Rol>('operador')
  const [clienteId, setClienteId] = useState<number | null>(null)
  const [permisos, setPermisos] = useState<Permisos>(sinPermisos())
  const [activo, setActivo] = useState(true)
  const [error, setError] = useState<string | undefined>()

  useEffect(() => {
    if (!perfil) return
    setNombre(perfil.nombre)
    setRol(perfil.rol)
    setClienteId(perfil.cliente_id)
    setPermisos({
      pedidos: perfil.perm_pedidos,
      produccion: perfil.perm_produccion,
      inventario: perfil.perm_inventario,
      finanzas: perfil.perm_finanzas,
      ferias: perfil.perm_ferias,
      contabilidad: perfil.perm_contabilidad,
      compras: perfil.perm_compras,
    })
    setActivo(perfil.activo)
    setError(undefined)
    actualizar.reset()
    reenviar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perfil])

  const soyYo = perfil?.id === sesion?.user.id
  return (
    <HojaFormulario abierta={perfil !== null} alCambiar={(v) => !v && alCerrar()} titulo="Editar cuenta" descripcion={perfil?.correo ?? undefined}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!perfil) return
          if (rol === 'mayorista' && clienteId === null) return setError('Elige el cliente al que pertenece esta cuenta.')
          setError(undefined)
          actualizar.mutate(
            {
              id: perfil.id,
              nombre: nombre.trim(),
              rol,
              activo,
              cliente_id: rol === 'mayorista' ? clienteId : null,
              perm_pedidos: rol === 'operador' && permisos.pedidos,
              perm_produccion: rol === 'operador' && permisos.produccion,
              perm_inventario: rol === 'operador' && permisos.inventario,
              perm_finanzas: rol === 'operador' && permisos.finanzas,
              perm_ferias: rol === 'operador' && permisos.ferias,
              perm_contabilidad: rol === 'operador' && permisos.contabilidad,
              perm_compras: rol === 'operador' && permisos.compras,
            },
            { onSuccess: () => (toast.success('Cuenta actualizada. Los cambios aplican de inmediato.'), alCerrar()) },
          )
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="us-nombre">Nombre</FieldLabel>
            <Input id="us-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </Field>
          <CamposRol rol={rol} setRol={setRol} clienteId={clienteId} setClienteId={setClienteId} permisos={permisos} setPermisos={setPermisos} error={error} />
          <Field orientation="horizontal">
            <Switch id="us-activo" checked={activo} onCheckedChange={setActivo} disabled={soyYo} />
            <FieldLabel htmlFor="us-activo">Cuenta activa {soyYo && '(no puedes desactivar tu propia cuenta)'}</FieldLabel>
          </Field>
          {!activo && <p className="-mt-3 text-sm text-warning">Al desactivarla, pierde el acceso a todo de inmediato, aunque tenga la sesión abierta.</p>}
          <PieFormulario
            pendiente={actualizar.isPending}
            error={actualizar.error}
            alCancelar={alCerrar}
            extra={
              perfil?.correo ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={reenviar.isPending}
                  onClick={() =>
                    reenviar.mutate(perfil.correo!, {
                      onSuccess: () => toast.success(`Enviamos un enlace de acceso a ${perfil.correo}.`),
                      onError: (e) => toast.error(mensajeError(e)),
                    })
                  }
                >
                  <Send data-icon="inline-start" />
                  {reenviar.isPending ? 'Enviando…' : 'Reenviar acceso'}
                </Button>
              ) : null
            }
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}

function FormularioInvitacion({ abierta, alCambiar }: { abierta: boolean; alCambiar: (v: boolean) => void }) {
  const invitar = useInvitarUsuario()
  const [correo, setCorreo] = useState('')
  const [nombre, setNombre] = useState('')
  const [rol, setRol] = useState<Rol>('operador')
  const [clienteId, setClienteId] = useState<number | null>(null)
  const [permisos, setPermisos] = useState<Permisos>(sinPermisos())
  const [errores, setErrores] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!abierta) return
    setCorreo('')
    setNombre('')
    setRol('operador')
    setClienteId(null)
    setPermisos(sinPermisos())
    setErrores({})
    invitar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Invitar usuario"
      descripcion="Le llegará un correo para crear su contraseña. La cuenta queda activa con el rol que elijas."
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const er: Record<string, string> = {}
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) er.correo = 'Revisa el correo.'
          if (rol === 'mayorista' && clienteId === null) er.cliente = 'Elige el cliente al que pertenece esta cuenta.'
          setErrores(er)
          if (Object.keys(er).length) return
          invitar.mutate(
            { correo: correo.trim().toLowerCase(), nombre: nombre.trim(), rol, cliente_id: rol === 'mayorista' ? clienteId : null, permisos },
            { onSuccess: () => (toast.success(`Invitación enviada a ${correo.trim()}.`), alCambiar(false)) },
          )
        }}
      >
        <FieldGroup>
          <Field data-invalid={Boolean(errores.correo)}>
            <FieldLabel htmlFor="inv-correo">Correo</FieldLabel>
            <Input id="inv-correo" type="email" inputMode="email" autoCapitalize="none" value={correo} onChange={(e) => setCorreo(e.target.value)} />
            {errores.correo && <FieldError>{errores.correo}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="inv-nombre">Nombre</FieldLabel>
            <Input id="inv-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </Field>
          <CamposRol rol={rol} setRol={setRol} clienteId={clienteId} setClienteId={setClienteId} permisos={permisos} setPermisos={setPermisos} error={errores.cliente} />
          <PieFormulario pendiente={invitar.isPending} error={invitar.error} alCancelar={() => alCambiar(false)} textoGuardar="Enviar invitación" />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
