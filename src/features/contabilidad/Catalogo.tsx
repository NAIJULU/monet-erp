import { Download, Plus, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { NOMBRE_CLASE, parsearCatalogo, tablaCSV, type CuentaContable, type Naturaleza } from '@/lib/contabilidad'
import { descargarCSV } from '@/lib/descargas'
import { useCuentas, useGuardarCuenta, useImportarCatalogo } from '@/lib/queries/contabilidad'
import { coincide, contar } from '@/lib/texto'
import { cn } from '@/lib/utils'

const NOMBRE_NATURALEZA: Record<Naturaleza, string> = { debito: 'Débito', credito: 'Crédito' }

/** El plan de cuentas: se puede cargar completo desde un archivo o ajustar cuenta por cuenta. */
export function Catalogo({ edita }: { edita: boolean }) {
  const cuentas = useCuentas()
  const [busqueda, setBusqueda] = useState('')
  const [formulario, setFormulario] = useState<{ cuenta?: CuentaContable } | null>(null)
  const [cargando, setCargando] = useState(false)

  if (cuentas.isPending) return <ListaCargando />
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} alReintentar={() => cuentas.refetch()} />

  const visibles = cuentas.data.filter((c) => coincide(`${c.codigo} ${c.nombre}`, busqueda))
  const descargar = () =>
    descargarCSV(
      'catalogo-de-cuentas.csv',
      tablaCSV(
        ['Código', 'Nombre', 'Naturaleza'],
        cuentas.data.filter((c) => c.activo).map((c) => [c.codigo, c.nombre, NOMBRE_NATURALEZA[c.naturaleza]]),
      ),
    )

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Este catálogo es provisional, pendiente de la revisión de la asesora o la contadora. Se puede descargar, ajustar en
        Excel y volver a cargar.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <div className="min-w-48 flex-1">
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar por código o nombre" />
        </div>
        <Button variant="outline" onClick={descargar}>
          <Download data-icon="inline-start" />
          Descargar catálogo
        </Button>
        {edita && (
          <>
            <Button variant="outline" onClick={() => setCargando(true)}>
              <Upload data-icon="inline-start" />
              Cargar catálogo
            </Button>
            <Button onClick={() => setFormulario({})}>
              <Plus data-icon="inline-start" />
              Nueva cuenta
            </Button>
          </>
        )}
      </div>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {visibles.map((c) => {
          const contenido = (
            <>
              <span
                className={cn('min-w-0 flex-1 truncate', !c.acepta_movimiento && 'font-semibold')}
                style={{ paddingLeft: `${Math.min(Math.max(c.codigo.length - 1, 0), 6) * 0.5}rem` }}
              >
                <span className="tabular-nums">{c.codigo}</span> {c.nombre}
              </span>
              <span className="flex shrink-0 gap-1">
                {c.exige_tercero && <Badge variant="secondary">Pide tercero</Badge>}
                {!c.activo && <Badge variant="neutral">Inactiva</Badge>}
              </span>
            </>
          )
          return (
            <li key={c.id}>
              {edita ? (
                <button
                  type="button"
                  onClick={() => setFormulario({ cuenta: c })}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {contenido}
                </button>
              ) : (
                <div className="flex items-center gap-3 px-4 py-2.5 text-sm">{contenido}</div>
              )}
            </li>
          )
        })}
        {visibles.length === 0 && <li className="py-8 text-center text-sm text-muted-foreground">Ninguna cuenta coincide con “{busqueda}”.</li>}
      </ul>
      <FormularioCuenta abierta={formulario !== null} alCambiar={(v) => !v && setFormulario(null)} cuenta={formulario?.cuenta} cuentas={cuentas.data} />
      <CargarCatalogo abierta={cargando} alCambiar={setCargando} />
    </div>
  )
}

function FormularioCuenta({
  abierta,
  alCambiar,
  cuenta,
  cuentas,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  cuenta?: CuentaContable
  cuentas: CuentaContable[]
}) {
  const guardar = useGuardarCuenta()
  const [codigo, setCodigo] = useState('')
  const [nombre, setNombre] = useState('')
  const [naturaleza, setNaturaleza] = useState<Naturaleza>('debito')
  const [exigeTercero, setExigeTercero] = useState(false)
  const [activo, setActivo] = useState(true)
  const [intentado, setIntentado] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setCodigo(cuenta?.codigo ?? '')
    setNombre(cuenta?.nombre ?? '')
    setNaturaleza(cuenta?.naturaleza ?? 'debito')
    setExigeTercero(cuenta?.exige_tercero ?? false)
    setActivo(cuenta?.activo ?? true)
    setIntentado(false)
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const errorCodigo = cuenta
    ? null
    : !/^[1-9]\d*$/.test(codigo)
      ? 'El código va solo con números y no empieza por cero.'
      : cuentas.some((c) => c.codigo === codigo)
        ? 'Ya existe una cuenta con ese código.'
        : null
  const clase = /^[1-9]/.test(codigo) ? NOMBRE_CLASE[Number(codigo[0])] : null

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={cuenta ? `Cuenta ${cuenta.codigo}` : 'Nueva cuenta'}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          setIntentado(true)
          if (errorCodigo || !nombre.trim()) return
          guardar.mutate(
            { id: cuenta?.id, codigo, nombre: nombre.trim(), naturaleza, exige_tercero: exigeTercero, activo },
            {
              onSuccess: () => {
                toast.success(cuenta ? 'Cuenta guardada.' : 'Cuenta creada.')
                alCambiar(false)
              },
            },
          )
        }}
      >
        <FieldGroup>
          {!cuenta && (
            <Field data-invalid={intentado && Boolean(errorCodigo)}>
              <FieldLabel htmlFor="cta-codigo">Código</FieldLabel>
              <Input
                id="cta-codigo"
                inputMode="numeric"
                value={codigo}
                maxLength={12}
                aria-invalid={intentado && Boolean(errorCodigo)}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '')
                  setCodigo(v)
                  // Activo, gastos y costos suben por el débito; pasivo, patrimonio e ingresos por el crédito.
                  if (/^[1-9]/.test(v)) setNaturaleza(['2', '3', '4'].includes(v[0]) ? 'credito' : 'debito')
                }}
              />
              <FieldDescription>
                {clase ? `Clase: ${clase}. Queda debajo de la cuenta cuyo código empieza igual.` : 'El primer número dice la clase (1 activo, 2 pasivo…).'}
              </FieldDescription>
              {intentado && errorCodigo && <FieldError>{errorCodigo}</FieldError>}
            </Field>
          )}
          <Field data-invalid={intentado && !nombre.trim()}>
            <FieldLabel htmlFor="cta-nombre">Nombre</FieldLabel>
            <Input id="cta-nombre" value={nombre} maxLength={120} aria-invalid={intentado && !nombre.trim()} onChange={(e) => setNombre(e.target.value)} />
            {intentado && !nombre.trim() && <FieldError>Escribe el nombre de la cuenta.</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="cta-naturaleza">Naturaleza</FieldLabel>
            <Select value={naturaleza} onValueChange={(v) => setNaturaleza(v as Naturaleza)}>
              <SelectTrigger id="cta-naturaleza" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="debito">Débito (activo, gastos, costos)</SelectItem>
                <SelectItem value="credito">Crédito (pasivo, patrimonio, ingresos)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field orientation="horizontal">
            <Switch id="cta-tercero" checked={exigeTercero} onCheckedChange={setExigeTercero} />
            <FieldLabel htmlFor="cta-tercero">Pide un tercero en cada movimiento</FieldLabel>
          </Field>
          {cuenta && (
            <Field orientation="horizontal">
              <Switch id="cta-activo" checked={activo} onCheckedChange={setActivo} />
              <FieldLabel htmlFor="cta-activo">Cuenta activa</FieldLabel>
            </Field>
          )}
          <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => alCambiar(false)} textoGuardar={cuenta ? 'Guardar' : 'Crear cuenta'} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}

function CargarCatalogo({ abierta, alCambiar }: { abierta: boolean; alCambiar: (v: boolean) => void }) {
  const importar = useImportarCatalogo()
  const [texto, setTexto] = useState('')
  const [desactivar, setDesactivar] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setTexto('')
    setDesactivar(false)
    importar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const leido = useMemo(() => (texto.trim() ? parsearCatalogo(texto) : null), [texto])
  const listo = leido !== null && leido.errores.length === 0 && leido.cuentas.length > 0

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Cargar catálogo de cuentas"
      descripcion="Un archivo CSV (o pegado desde Excel) con una cuenta por renglón: código y nombre. Las cuentas que ya existen se actualizan; las nuevas se crean."
    >
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          if (!listo) return
          importar.mutate(
            { cuentas: leido.cuentas, desactivarFaltantes: desactivar },
            {
              onSuccess: (r) => {
                toast.success(
                  `Catálogo cargado: ${r.creadas} nuevas, ${r.actualizadas} actualizadas` + (r.desactivadas ? `, ${r.desactivadas} desactivadas.` : '.'),
                )
                alCambiar(false)
              },
            },
          )
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="cat-archivo">Archivo</FieldLabel>
            <Input
              id="cat-archivo"
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              onChange={async (e) => {
                const archivo = e.target.files?.[0]
                if (archivo) setTexto(await archivo.text())
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="cat-texto">O pega aquí las cuentas</FieldLabel>
            <Textarea
              id="cat-texto"
              rows={6}
              value={texto}
              placeholder={'110505;Caja general\n111005;Banco'}
              className="font-mono text-sm"
              onChange={(e) => setTexto(e.target.value)}
            />
          </Field>
          {leido && leido.errores.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>{contar(leido.errores.length, 'renglón tiene', 'renglones tienen')} problemas</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {leido.errores.slice(0, 6).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                  {leido.errores.length > 6 && <li>…y {leido.errores.length - 6} más.</li>}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          {listo && (
            <Alert>
              <AlertDescription>Se leyeron {contar(leido.cuentas.length, 'cuenta')}. Revisa y carga.</AlertDescription>
            </Alert>
          )}
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={desactivar} onCheckedChange={(v) => setDesactivar(v === true)} className="mt-0.5" />
            <span>
              Desactivar las cuentas que no vengan en el archivo
              <span className="block text-muted-foreground">
                Úsalo cuando el archivo es el catálogo completo. Si alguna cuenta que falta está en uso, la carga se rechaza entera.
              </span>
            </span>
          </label>
          <PieFormulario
            pendiente={importar.isPending}
            error={importar.error}
            alCancelar={() => alCambiar(false)}
            textoGuardar={listo ? `Cargar ${contar(leido.cuentas.length, 'cuenta')}` : 'Cargar'}
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
