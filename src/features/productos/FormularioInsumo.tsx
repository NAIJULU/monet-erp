import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { precioEnUnidad, textoPrecio, unidadDePrecio } from '@/lib/compras'
import { NOMBRE_TIPO, UNIDAD_SINGULAR } from '@/lib/etiquetas'
import { formatoFecha } from '@/lib/formato'
import { useGuardarInsumo } from '@/lib/queries/catalogo'
import { useUltimosPrecios } from '@/lib/queries/compras'
import { textoONulo } from '@/lib/texto'
import type { Insumo } from '@/lib/tipos'
import { NOMBRE_UNIDAD, UNIDADES } from '@/lib/unidades'
import { HistorialCosto } from './HistorialCosto'

const SIN_UNIDAD = 'sin_unidad'

const esquema = z
  .object({
    nombre: z.string().trim().min(1, 'Escribe el nombre.').max(120),
    tipo: z.enum(['ingrediente', 'empaque', 'proceso', 'otro']),
    unidad_base: z.enum(['g', 'kg', 'ml', 'l', 'und']).nullable(),
    costo_unitario: z.number().min(0, 'No puede ser negativo.').nullable(),
    estado_costo: z.enum(['confirmado', 'aproximado', 'pendiente']),
    stock_minimo: z.number().min(0, 'No puede ser negativo.').nullable(),
    nota: z.string().max(500),
    activo: z.boolean(),
  })
  .superRefine((d, ctx) => {
    if (d.costo_unitario !== null && d.unidad_base === null) {
      ctx.addIssue({ code: 'custom', path: ['unidad_base'], message: 'Para registrar el costo, elige la unidad.' })
    }
  })
type Datos = z.infer<typeof esquema>

export function FormularioInsumo({
  abierta,
  alCambiar,
  insumo,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  insumo?: Insumo
}) {
  const guardar = useGuardarInsumo()
  const precios = useUltimosPrecios(abierta && Boolean(insumo))
  const form = useForm<Datos>({ resolver: zodResolver(esquema) })

  useEffect(() => {
    if (!abierta) return
    form.reset({
      nombre: insumo?.nombre ?? '',
      tipo: insumo?.tipo ?? 'ingrediente',
      unidad_base: insumo?.unidad_base ?? null,
      costo_unitario: insumo?.costo?.costo_unitario ?? null,
      estado_costo: insumo?.costo?.estado_dato ?? 'confirmado',
      stock_minimo: insumo?.stock_minimo ?? null,
      nota: insumo?.nota ?? '',
      activo: insumo?.activo ?? true,
    })
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const tipo = form.watch('tipo')
  const unidad = form.watch('unidad_base')
  const e = form.formState.errors
  // El costo no cambia solo: se muestra lo último que se pagó y la administración decide si lo usa.
  const ultima = insumo ? precios.data?.find((p) => p.insumo_id === insumo.id) : undefined
  const costoUltima = ultima ? precioEnUnidad(ultima.costo_unitario, ultima.unidad_base, unidad) : null
  const unidadHablada = ultima?.unidad_base ? unidadDePrecio(ultima.unidad_base) : null

  const enviar = form.handleSubmit((d) =>
    guardar.mutate(
      {
        id: insumo?.id,
        nombre: d.nombre,
        tipo: d.tipo,
        unidad_base: d.tipo === 'proceso' ? null : d.unidad_base,
        stock_minimo: d.tipo === 'proceso' ? null : d.stock_minimo,
        activo: d.activo,
        nota: textoONulo(d.nota),
        costo_unitario: d.tipo === 'proceso' ? null : d.costo_unitario,
        estado_costo: d.estado_costo,
      },
      {
        onSuccess: () => {
          toast.success(insumo ? 'Insumo guardado.' : 'Insumo creado.')
          alCambiar(false)
        },
      },
    ),
  )

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={insumo ? `Editar ${insumo.nombre}` : 'Nuevo insumo'}>
      <form onSubmit={enviar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(e.nombre)}>
            <FieldLabel htmlFor="i-nombre">Nombre</FieldLabel>
            <Input id="i-nombre" aria-invalid={Boolean(e.nombre)} {...form.register('nombre')} />
            <FieldError errors={[e.nombre]} />
          </Field>
          <Controller
            control={form.control}
            name="tipo"
            render={({ field }) => (
              <Field>
                <FieldLabel htmlFor="i-tipo">Tipo</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="i-tipo" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(NOMBRE_TIPO) as (keyof typeof NOMBRE_TIPO)[]).map((t) => (
                      <SelectItem key={t} value={t}>
                        {NOMBRE_TIPO[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {tipo === 'proceso' && (
                  <FieldDescription>Los procesos (mano de obra) no llevan inventario; su costo va en la receta.</FieldDescription>
                )}
              </Field>
            )}
          />
          {tipo !== 'proceso' && (
            <>
              <Controller
                control={form.control}
                name="unidad_base"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.unidad_base)}>
                    <FieldLabel htmlFor="i-unidad">Unidad de inventario</FieldLabel>
                    <Select
                      value={field.value ?? SIN_UNIDAD}
                      onValueChange={(v) => field.onChange(v === SIN_UNIDAD ? null : v)}
                    >
                      <SelectTrigger id="i-unidad" className="w-full" aria-invalid={Boolean(e.unidad_base)}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SIN_UNIDAD}>Sin definir</SelectItem>
                        {UNIDADES.map((u) => (
                          <SelectItem key={u} value={u}>
                            {NOMBRE_UNIDAD[u]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>En esta unidad se llevan las existencias y el costo de compra.</FieldDescription>
                    <FieldError errors={[e.unidad_base]} />
                  </Field>
                )}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Controller
                  control={form.control}
                  name="costo_unitario"
                  render={({ field }) => (
                    <Field data-invalid={Boolean(e.costo_unitario)}>
                      <FieldLabel htmlFor="i-costo">
                        Costo por {unidad ? UNIDAD_SINGULAR[unidad] : 'unidad'}
                      </FieldLabel>
                      <CampoMoneda id="i-costo" valor={field.value} alCambiar={field.onChange} decimales={4} />
                      <FieldError errors={[e.costo_unitario]} />
                    </Field>
                  )}
                />
                <Controller
                  control={form.control}
                  name="estado_costo"
                  render={({ field }) => (
                    <Field>
                      <FieldLabel htmlFor="i-estado">Ese costo es</FieldLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="i-estado" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="confirmado">Confirmado</SelectItem>
                          <SelectItem value="aproximado">Aproximado</SelectItem>
                          <SelectItem value="pendiente">Por confirmar</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                />
              </div>
              {ultima && costoUltima !== null && (
                <div className="-mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-secondary/60 px-3 py-2 text-sm">
                  <span>
                    Última compra: <strong>{textoPrecio(precioEnUnidad(ultima.costo_unitario, ultima.unidad_base, unidadHablada), unidadHablada)}</strong>
                    <span className="text-muted-foreground">
                      {' '}
                      · {formatoFecha(ultima.fecha)} · {ultima.proveedor}
                    </span>
                  </span>
                  {form.watch('costo_unitario') !== costoUltima && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        form.setValue('costo_unitario', costoUltima, { shouldDirty: true })
                        form.setValue('estado_costo', 'confirmado', { shouldDirty: true })
                      }}
                    >
                      Usar este costo
                    </Button>
                  )}
                </div>
              )}
              {insumo && <HistorialCosto item={{ tipo: 'insumo', id: insumo.id }} unidad={insumo.unidad_base} />}
              <Controller
                control={form.control}
                name="stock_minimo"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.stock_minimo)}>
                    <FieldLabel htmlFor="i-minimo">Existencia mínima (alerta)</FieldLabel>
                    <CampoCantidad
                      id="i-minimo"
                      valor={field.value}
                      alCambiar={field.onChange}
                      sufijo={unidad ?? undefined}
                    />
                    <FieldDescription>Opcional. Avisa cuando la existencia baje de este número.</FieldDescription>
                    <FieldError errors={[e.stock_minimo]} />
                  </Field>
                )}
              />
            </>
          )}
          <Field>
            <FieldLabel htmlFor="i-nota">Nota (opcional)</FieldLabel>
            <Textarea id="i-nota" rows={2} {...form.register('nota')} />
          </Field>
          {insumo && (
            <Controller
              control={form.control}
              name="activo"
              render={({ field }) => (
                <Field orientation="horizontal">
                  <Switch id="i-activo" checked={field.value} onCheckedChange={field.onChange} />
                  <FieldLabel htmlFor="i-activo">Activo</FieldLabel>
                </Field>
              )}
            />
          )}
          <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => alCambiar(false)} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
