import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { digitoVerificacion, NOMBRE_TIPO_DOCUMENTO, type Tercero } from '@/lib/contabilidad'
import { formatoFecha } from '@/lib/formato'
import { useAjustesFacturacion } from '@/lib/queries/facturacion'
import { useGuardarTercero } from '@/lib/queries/contabilidad'
import { textoONulo } from '@/lib/texto'

const esquema = z
  .object({
    nombre: z.string().trim().min(1, 'Escribe el nombre o la razón social.').max(160),
    tipo_documento: z.enum(['', 'NIT', 'CC', 'CE', 'PAS', 'OTRO']),
    numero_documento: z.string().trim().max(30),
    direccion: z.string().max(200),
    municipio: z.string().max(80),
    municipio_codigo: z.union([z.literal(''), z.string().trim().regex(/^\d{5}$/, 'Son cinco números, por ejemplo 05001.')]),
    telefono: z.string().max(40),
    correo: z.union([z.literal(''), z.string().trim().email('Revisa el correo.')]),
    es_cliente: z.boolean(),
    es_proveedor: z.boolean(),
    es_socio: z.boolean(),
    es_empleado: z.boolean(),
    notas: z.string().max(1000),
    activo: z.boolean(),
    // Datos para impuestos: vacío es «no se sabe».
    tipo_persona: z.enum(['', 'natural', 'juridica']),
    regimen: z.enum(['', 'ordinario', 'simple']),
    declarante: z.enum(['', 'si', 'no']),
    responsable_iva: z.enum(['', 'si', 'no']),
    facturador_electronico: z.enum(['', 'si', 'no']),
  })
  .superRefine((d, ctx) => {
    if (d.tipo_documento && !d.numero_documento) {
      ctx.addIssue({ code: 'custom', path: ['numero_documento'], message: 'Escribe el número del documento.' })
    }
    if (!d.tipo_documento && d.numero_documento) {
      ctx.addIssue({ code: 'custom', path: ['tipo_documento'], message: 'Elige el tipo de documento.' })
    }
    if (d.tipo_documento === 'NIT' && d.numero_documento && !/^\d{5,15}$/.test(d.numero_documento.replace(/[.\s]/g, ''))) {
      ctx.addIssue({ code: 'custom', path: ['numero_documento'], message: 'El NIT va solo con números, sin el dígito de verificación.' })
    }
  })
type Datos = z.infer<typeof esquema>

const SI_NO = [
  ['si', 'Sí'],
  ['no', 'No'],
] as const
const TRIBUTARIOS = [
  ['tipo_persona', 'Persona o empresa', [['natural', 'Persona'], ['juridica', 'Empresa']]],
  ['regimen', 'Régimen', [['ordinario', 'Ordinario'], ['simple', 'SIMPLE']]],
  ['declarante', 'Declara renta', SI_NO],
  ['responsable_iva', 'Responsable de IVA', SI_NO],
  ['facturador_electronico', 'Da factura electrónica', SI_NO],
] as const
const aTexto = (v: boolean | null | undefined) => (v === true ? 'si' : v === false ? 'no' : '')
const aBooleano = (v: '' | 'si' | 'no') => (v === '' ? null : v === 'si')

const ROLES = [
  ['es_proveedor', 'Proveedor'],
  ['es_cliente', 'Cliente'],
  ['es_socio', 'Socio'],
  ['es_empleado', 'Empleado'],
] as const

export function FormularioTercero({
  abierta,
  alCambiar,
  tercero,
  iniciales,
  alGuardar,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  tercero?: Tercero
  iniciales?: Partial<Pick<Tercero, 'es_socio' | 'es_proveedor' | 'es_cliente' | 'es_empleado'>>
  alGuardar?: (id: number) => void
}) {
  const guardar = useGuardarTercero()
  const form = useForm<Datos>({ resolver: zodResolver(esquema) })

  useEffect(() => {
    if (!abierta) return
    form.reset({
      nombre: tercero?.nombre ?? '',
      tipo_documento: tercero?.tipo_documento ?? '',
      numero_documento: tercero?.numero_documento ?? '',
      direccion: tercero?.direccion ?? '',
      municipio: tercero?.municipio ?? '',
      municipio_codigo: tercero?.municipio_codigo ?? '',
      telefono: tercero?.telefono ?? '',
      correo: tercero?.correo ?? '',
      es_cliente: tercero?.es_cliente ?? iniciales?.es_cliente ?? false,
      es_proveedor: tercero?.es_proveedor ?? iniciales?.es_proveedor ?? false,
      es_socio: tercero?.es_socio ?? iniciales?.es_socio ?? false,
      es_empleado: tercero?.es_empleado ?? iniciales?.es_empleado ?? false,
      notas: tercero?.notas ?? '',
      activo: tercero?.activo ?? true,
      tipo_persona: tercero?.tipo_persona ?? '',
      regimen: tercero?.regimen ?? '',
      declarante: aTexto(tercero?.declarante),
      responsable_iva: aTexto(tercero?.responsable_iva),
      facturador_electronico: aTexto(tercero?.facturador_electronico),
    })
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const e = form.formState.errors
  // El código del municipio solo hace falta para los documentos electrónicos.
  const conFactura = Boolean(useAjustesFacturacion().data?.activa)
  const tipo = form.watch('tipo_documento')
  const numero = (form.watch('numero_documento') ?? '').replace(/[.\s]/g, '')
  const dv = tipo === 'NIT' && /^\d{5,15}$/.test(numero) ? digitoVerificacion(numero) : null

  const enviar = form.handleSubmit((d) => {
    const documento = d.numero_documento.replace(/[.\s]/g, '')
    guardar.mutate(
      {
        id: tercero?.id,
        nombre: d.nombre,
        tipo_documento: d.tipo_documento || null,
        numero_documento: documento || null,
        digito_verificacion: d.tipo_documento === 'NIT' && documento ? digitoVerificacion(documento) : null,
        direccion: textoONulo(d.direccion),
        municipio: textoONulo(d.municipio),
        ...(conFactura ? { municipio_codigo: textoONulo(d.municipio_codigo) } : {}),
        telefono: textoONulo(d.telefono),
        correo: textoONulo(d.correo),
        es_cliente: d.es_cliente,
        es_proveedor: d.es_proveedor,
        es_socio: d.es_socio,
        es_empleado: d.es_empleado,
        notas: textoONulo(d.notas),
        activo: d.activo,
        tipo_persona: d.tipo_persona || null,
        regimen: d.regimen || null,
        declarante: aBooleano(d.declarante),
        responsable_iva: aBooleano(d.responsable_iva),
        facturador_electronico: aBooleano(d.facturador_electronico),
      },
      {
        onSuccess: (id) => {
          toast.success(tercero ? 'Tercero guardado.' : 'Tercero creado.')
          alCambiar(false)
          alGuardar?.(id)
        },
      },
    )
  })

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo={tercero ? 'Editar tercero' : 'Nuevo tercero'}
      descripcion="Una persona o empresa con la que el negocio tiene cuentas: proveedor, cliente, socio o empleado."
    >
      <form onSubmit={enviar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(e.nombre)}>
            <FieldLabel htmlFor="t-nombre">Nombre o razón social</FieldLabel>
            <Input id="t-nombre" aria-invalid={Boolean(e.nombre)} {...form.register('nombre')} />
            <FieldError errors={[e.nombre]} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Controller
              control={form.control}
              name="tipo_documento"
              render={({ field }) => (
                <Field data-invalid={Boolean(e.tipo_documento)}>
                  <FieldLabel htmlFor="t-tipo">Tipo de documento</FieldLabel>
                  <Select value={field.value || 'ninguno'} onValueChange={(v) => field.onChange(v === 'ninguno' ? '' : v)}>
                    <SelectTrigger id="t-tipo" className="w-full" aria-invalid={Boolean(e.tipo_documento)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ninguno">Aún no lo tengo</SelectItem>
                      {Object.entries(NOMBRE_TIPO_DOCUMENTO).map(([v, t]) => (
                        <SelectItem key={v} value={v}>
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError errors={[e.tipo_documento]} />
                </Field>
              )}
            />
            <Field data-invalid={Boolean(e.numero_documento)}>
              <FieldLabel htmlFor="t-numero">Número</FieldLabel>
              <Input id="t-numero" inputMode="numeric" autoComplete="off" aria-invalid={Boolean(e.numero_documento)} {...form.register('numero_documento')} />
              {dv !== null && <FieldDescription>Dígito de verificación: {dv}</FieldDescription>}
              <FieldError errors={[e.numero_documento]} />
            </Field>
          </div>
          <Field>
            <FieldLabel>Qué es para el negocio</FieldLabel>
            <div className="grid grid-cols-2 gap-2">
              {ROLES.map(([campo, etiqueta]) => (
                <Controller
                  key={campo}
                  control={form.control}
                  name={campo}
                  render={({ field }) => (
                    <label className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm">
                      <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
                      {etiqueta}
                    </label>
                  )}
                />
              ))}
            </div>
          </Field>
          {form.watch('es_proveedor') && (
            <Field>
              <FieldLabel>Para impuestos (como proveedor)</FieldLabel>
              <div className="grid gap-3 sm:grid-cols-2">
                {TRIBUTARIOS.map(([campo, etiqueta, opciones]) => (
                  <Controller
                    key={campo}
                    control={form.control}
                    name={campo}
                    render={({ field }) => (
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`t-${campo}`} className="text-sm text-muted-foreground">
                          {etiqueta}
                        </label>
                        <Select value={field.value || 'nose'} onValueChange={(v) => field.onChange(v === 'nose' ? '' : v)}>
                          <SelectTrigger id={`t-${campo}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="nose">No se sabe</SelectItem>
                            {opciones.map(([v, t]) => (
                              <SelectItem key={v} value={v}>
                                {t}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  />
                ))}
              </div>
              <FieldDescription>
                Con esto la app sabe si una compra lleva retención o necesita documento soporte.{' '}
                {tercero?.rut_fecha ? `RUT guardado del ${formatoFecha(tercero.rut_fecha)}.` : 'Sin RUT guardado.'} El RUT se adjunta desde Compras.
              </FieldDescription>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="t-telefono">Teléfono</FieldLabel>
              <Input id="t-telefono" type="tel" inputMode="tel" {...form.register('telefono')} />
            </Field>
            <Field data-invalid={Boolean(e.correo)}>
              <FieldLabel htmlFor="t-correo">Correo</FieldLabel>
              <Input id="t-correo" type="email" inputMode="email" autoCapitalize="none" aria-invalid={Boolean(e.correo)} {...form.register('correo')} />
              <FieldError errors={[e.correo]} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field>
              <FieldLabel htmlFor="t-direccion">Dirección</FieldLabel>
              <Input id="t-direccion" {...form.register('direccion')} />
            </Field>
            <Field>
              <FieldLabel htmlFor="t-municipio">Municipio</FieldLabel>
              <Input id="t-municipio" {...form.register('municipio')} />
            </Field>
          </div>
          {conFactura && (
            <Field data-invalid={Boolean(e.municipio_codigo)}>
              <FieldLabel htmlFor="t-municipio-codigo">Código del municipio (opcional)</FieldLabel>
              <Input
                id="t-municipio-codigo"
                inputMode="numeric"
                maxLength={5}
                placeholder="05001"
                aria-invalid={Boolean(e.municipio_codigo)}
                {...form.register('municipio_codigo')}
              />
              <FieldDescription>Los cinco números con que la DIAN identifica el municipio. Sale en la factura electrónica.</FieldDescription>
              <FieldError errors={[e.municipio_codigo]} />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="t-notas">Notas</FieldLabel>
            <Textarea id="t-notas" rows={2} {...form.register('notas')} />
          </Field>
          {tercero && (
            <Controller
              control={form.control}
              name="activo"
              render={({ field }) => (
                <Field orientation="horizontal">
                  <Switch id="t-activo" checked={field.value} onCheckedChange={field.onChange} />
                  <FieldLabel htmlFor="t-activo">Tercero activo</FieldLabel>
                </Field>
              )}
            />
          )}
          <PieFormulario
            pendiente={guardar.isPending}
            error={guardar.error}
            alCancelar={() => alCambiar(false)}
            textoGuardar={tercero ? 'Guardar' : 'Crear tercero'}
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
