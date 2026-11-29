import { zodResolver } from '@hookform/resolvers/zod'
import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { TEXTO_BASE } from '@/components/Insignias'
import { PieFormulario } from '@/components/PieFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { mensajeError } from '@/lib/errores'
import { useEliminarLinea, useGuardarLinea, useInsumos } from '@/lib/queries/catalogo'
import { textoONulo } from '@/lib/texto'
import type { LineaReceta, Receta } from '@/lib/tipos'
import { NOMBRE_UNIDAD, UNIDADES } from '@/lib/unidades'

const esquema = z
  .object({
    insumo_id: z.number({ error: 'Elige el insumo.' }).nullable(),
    base_valor: z.enum(['por_helado', 'por_lote', 'desde_insumo', 'pendiente']),
    valor_registrado: z.number().min(0, 'No puede ser negativo.').nullable(),
    cantidad: z.number().positive('Debe ser mayor que cero.').nullable(),
    unidad: z.enum(['g', 'kg', 'ml', 'l', 'und']).nullable(),
    estado_dato: z.enum(['confirmado', 'aproximado', 'pendiente']),
    delegable: z.boolean(),
    nota: z.string().max(500),
  })
  .superRefine((d, ctx) => {
    if (d.insumo_id === null) ctx.addIssue({ code: 'custom', path: ['insumo_id'], message: 'Elige el insumo.' })
    if ((d.base_valor === 'por_helado' || d.base_valor === 'por_lote') && d.valor_registrado === null) {
      ctx.addIssue({ code: 'custom', path: ['valor_registrado'], message: 'Escribe el valor.' })
    }
    if (d.base_valor === 'desde_insumo' && (d.cantidad === null || d.unidad === null)) {
      ctx.addIssue({ code: 'custom', path: ['cantidad'], message: 'Para calcular desde el insumo, escribe cantidad y unidad.' })
    }
    if (d.cantidad !== null && d.unidad === null) {
      ctx.addIssue({ code: 'custom', path: ['unidad'], message: 'Elige la unidad.' })
    }
  })
type Datos = z.infer<typeof esquema>

const DESCRIPCION_BASE = {
  por_helado: 'El valor es lo que cuesta este insumo en un helado.',
  por_lote: 'El valor es lo que cuesta en una tanda; se divide entre el rendimiento.',
  desde_insumo: 'Se calcula con la cantidad por tanda y el costo registrado del insumo.',
  pendiente: 'No se usa en costos ni márgenes hasta que se confirme.',
} as const

export function FormularioLinea({
  abierta,
  alCambiar,
  receta,
  linea,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  receta: Receta
  linea?: LineaReceta
}) {
  const insumos = useInsumos()
  const guardar = useGuardarLinea()
  const eliminar = useEliminarLinea()
  const [confirmandoBorrar, setConfirmandoBorrar] = useState(false)
  const form = useForm<Datos>({ resolver: zodResolver(esquema) })

  useEffect(() => {
    if (!abierta) return
    form.reset({
      insumo_id: linea?.insumo_id ?? null,
      base_valor: linea?.base_valor ?? 'por_helado',
      valor_registrado: linea?.valor_registrado ?? null,
      cantidad: linea?.cantidad ?? null,
      unidad: linea?.unidad ?? null,
      estado_dato: linea?.estado_dato ?? 'confirmado',
      delegable: linea?.delegable ?? false,
      nota: linea?.nota ?? '',
    })
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const base = form.watch('base_valor')
  const insumoId = form.watch('insumo_id')
  const insumo = insumos.data?.find((i) => i.id === insumoId)
  const usados = new Set(receta.lineas.map((l) => l.insumo_id))
  const opciones = (insumos.data ?? []).filter((i) => i.activo && (!usados.has(i.id) || i.id === linea?.insumo_id))
  const e = form.formState.errors

  const enviar = form.handleSubmit((d) =>
    guardar.mutate(
      {
        id: linea?.id,
        receta_id: receta.id,
        insumo_id: d.insumo_id!,
        orden: linea?.orden ?? receta.lineas.reduce((m, l) => Math.max(m, l.orden), 0) + 1,
        valor_registrado: d.base_valor === 'desde_insumo' ? null : d.valor_registrado,
        base_valor: d.base_valor,
        estado_dato: d.estado_dato,
        cantidad: d.cantidad,
        unidad: d.cantidad === null ? null : d.unidad,
        delegable: insumo?.tipo === 'proceso' ? d.delegable : false,
        nota: textoONulo(d.nota),
      },
      {
        onSuccess: () => {
          toast.success(linea ? 'Línea guardada.' : 'Insumo agregado a la receta.')
          alCambiar(false)
        },
      },
    ),
  )

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo={linea ? `Editar ${linea.insumo.nombre}` : 'Agregar insumo a la receta'}
      >
        <form onSubmit={enviar} noValidate>
          <FieldGroup>
            <Controller
              control={form.control}
              name="insumo_id"
              render={({ field }) => (
                <Field data-invalid={Boolean(e.insumo_id)}>
                  <FieldLabel htmlFor="l-insumo">Insumo</FieldLabel>
                  <Select
                    value={field.value === null ? undefined : String(field.value)}
                    onValueChange={(v) => field.onChange(Number(v))}
                  >
                    <SelectTrigger id="l-insumo" className="w-full" aria-invalid={Boolean(e.insumo_id)}>
                      <SelectValue placeholder="Elige un insumo" />
                    </SelectTrigger>
                    <SelectContent>
                      {opciones.map((i) => (
                        <SelectItem key={i.id} value={String(i.id)}>
                          {i.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    ¿No está? Créalo en{' '}
                    <Link className="font-medium text-primary underline" to="/productos?vista=insumos">
                      Insumos
                    </Link>
                    .
                  </FieldDescription>
                  <FieldError errors={[e.insumo_id]} />
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="base_valor"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="l-base">¿Cómo se costea?</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="l-base" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(['por_helado', 'por_lote', 'desde_insumo', 'pendiente'] as const).map((b) => (
                        <SelectItem key={b} value={b}>
                          {b === 'pendiente' ? 'Sin confirmar' : TEXTO_BASE[b]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{DESCRIPCION_BASE[base ?? 'por_helado']}</FieldDescription>
                </Field>
              )}
            />
            {base !== 'desde_insumo' && (
              <Controller
                control={form.control}
                name="valor_registrado"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.valor_registrado)}>
                    <FieldLabel htmlFor="l-valor">
                      {base === 'por_helado' ? 'Valor por helado' : base === 'por_lote' ? 'Valor por tanda' : 'Valor anotado'}
                    </FieldLabel>
                    <CampoMoneda
                      id="l-valor"
                      valor={field.value}
                      alCambiar={field.onChange}
                      aria-invalid={Boolean(e.valor_registrado)}
                    />
                    <FieldError errors={[e.valor_registrado]} />
                  </Field>
                )}
              />
            )}
            <div className="grid grid-cols-[1fr_9rem] gap-3">
              <Controller
                control={form.control}
                name="cantidad"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.cantidad)}>
                    <FieldLabel htmlFor="l-cantidad">Cantidad por tanda</FieldLabel>
                    <CampoCantidad id="l-cantidad" valor={field.value} alCambiar={field.onChange} aria-invalid={Boolean(e.cantidad)} />
                    <FieldError errors={[e.cantidad]} />
                  </Field>
                )}
              />
              <Controller
                control={form.control}
                name="unidad"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.unidad)}>
                    <FieldLabel htmlFor="l-unidad">Unidad</FieldLabel>
                    <Select value={field.value ?? undefined} onValueChange={field.onChange}>
                      <SelectTrigger id="l-unidad" className="w-full" aria-invalid={Boolean(e.unidad)}>
                        <SelectValue placeholder="—" />
                      </SelectTrigger>
                      <SelectContent>
                        {UNIDADES.map((u) => (
                          <SelectItem key={u} value={u}>
                            {NOMBRE_UNIDAD[u]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldError errors={[e.unidad]} />
                  </Field>
                )}
              />
            </div>
            <p className="-mt-3 text-sm text-muted-foreground">
              Opcional. Sin cantidad, la producción no descuenta este insumo del inventario.
            </p>
            <Controller
              control={form.control}
              name="estado_dato"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="l-estado">Qué tan seguro es el dato</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="l-estado" className="w-full">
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
            {insumo?.tipo === 'proceso' && (
              <Controller
                control={form.control}
                name="delegable"
                render={({ field }) => (
                  <Field orientation="horizontal">
                    <Switch id="l-delegable" checked={field.value} onCheckedChange={field.onChange} />
                    <FieldLabel htmlFor="l-delegable">
                      A veces se paga a otra persona (si lo hace la dueña, no se paga)
                    </FieldLabel>
                  </Field>
                )}
              />
            )}
            <Field>
              <FieldLabel htmlFor="l-nota">Nota (opcional)</FieldLabel>
              <Textarea id="l-nota" rows={2} {...form.register('nota')} />
            </Field>
            <PieFormulario
              pendiente={guardar.isPending}
              error={guardar.error}
              alCancelar={() => alCambiar(false)}
              extra={
                linea ? (
                  <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmandoBorrar(true)}>
                    <Trash2 data-icon="inline-start" />
                    Quitar de la receta
                  </Button>
                ) : null
              }
            />
          </FieldGroup>
        </form>
      </HojaFormulario>
      {linea && (
        <ConfirmarAccion
          abierta={confirmandoBorrar}
          alCambiar={(v) => {
            setConfirmandoBorrar(v)
            if (!v) eliminar.reset()
          }}
          titulo={`¿Quitar ${linea.insumo.nombre} de la receta?`}
          descripcion="El insumo sigue existiendo; solo deja de contar en el costo de este producto."
          textoConfirmar="Quitar"
          peligrosa
          pendiente={eliminar.isPending}
          error={eliminar.isError ? mensajeError(eliminar.error) : null}
          alConfirmar={() =>
            eliminar.mutate(linea.id, {
              onSuccess: () => {
                toast.success(`${linea.insumo.nombre} se quitó de la receta.`)
                setConfirmandoBorrar(false)
                alCambiar(false)
              },
            })
          }
        />
      )}
    </>
  )
}
