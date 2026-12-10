import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { CampoComprobante } from '@/components/CampoComprobante'
import { CampoMoneda } from '@/components/CamposNumericos'
import { SelectorBuscable } from '@/components/SelectorBuscable'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import type { MovimientoFinanciero, TipoFinanciero } from '@/lib/finanzas'
import { formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import { tienePermiso } from '@/lib/permisos'
import { useProveedoresParaGasto } from '@/lib/queries/exogena'
import { type Categoria, useCategorias, useGuardarMovimientoFinanciero, useMetodosPago } from '@/lib/queries/finanzas'
import { usePedidos } from '@/lib/queries/pedidos'
import { cn } from '@/lib/utils'
import { AvisoSaldoPago } from '@/features/tesoreria/AvisoSaldoPago'

const NINGUNO = 'ninguno'

const esquema = z.object({
  tipo: z.enum(['ingreso', 'gasto']),
  fecha: z.string().min(1, 'Elige la fecha.'),
  valor: z.number({ error: 'Escribe el valor.' }).positive('Debe ser mayor que cero.').nullable(),
  concepto: z.string().trim().min(1, 'Describe el ingreso o gasto.').max(200),
  categoria_id: z.number().nullable(),
  metodo_pago_id: z.number().nullable(),
  pedido_id: z.number().nullable(),
  tercero_id: z.number().nullable(),
}).superRefine((d, ctx) => {
  if (d.valor === null) ctx.addIssue({ code: 'custom', path: ['valor'], message: 'Escribe el valor.' })
  if (d.categoria_id === null) ctx.addIssue({ code: 'custom', path: ['categoria_id'], message: 'Elige la categoría.' })
  if (d.metodo_pago_id === null) ctx.addIssue({ code: 'custom', path: ['metodo_pago_id'], message: 'Elige cómo se pagó.' })
})
type Datos = z.infer<typeof esquema>

export interface ValoresIniciales {
  tipo?: TipoFinanciero
  concepto?: string
  valor?: number | null
  /** La categoría, por su id o por su uso. Por nombre solo llegan los enlaces viejos. */
  categoria_id?: number | null
  uso?: Categoria['uso']
  categoria?: string
  pedido_id?: number | null
}

export function FormularioFinanciero({
  abierta,
  alCambiar,
  movimiento,
  iniciales,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  movimiento?: MovimientoFinanciero
  iniciales?: ValoresIniciales
}) {
  const { data: perfil } = usePerfil()
  const verPedidos = tienePermiso(perfil, 'pedidos')
  const categorias = useCategorias()
  const metodos = useMetodosPago()
  const pedidos = usePedidos({ habilitado: verPedidos })
  const guardar = useGuardarMovimientoFinanciero()
  const [archivo, setArchivo] = useState<File | null>(null)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState<Datos | null>(null)
  const [uuid, setUuid] = useState('')
  const form = useForm<Datos>({ resolver: zodResolver(esquema) })

  useEffect(() => {
    if (!abierta) return
    const tipo = movimiento?.tipo ?? iniciales?.tipo ?? 'gasto'
    const delTipo = (categorias.data ?? []).filter((c) => c.tipo === tipo)
    const categoria =
      (iniciales?.categoria_id ? delTipo.find((c) => c.id === iniciales.categoria_id)?.id : undefined) ??
      (iniciales?.uso ? delTipo.find((c) => c.uso === iniciales.uso && c.activo)?.id : undefined) ??
      (iniciales?.categoria ? delTipo.find((c) => c.nombre === iniciales.categoria)?.id : undefined) ??
      null
    form.reset({
      tipo,
      fecha: movimiento?.fecha ?? hoyBogota(),
      valor: movimiento?.valor ?? iniciales?.valor ?? null,
      concepto: movimiento?.concepto ?? iniciales?.concepto ?? '',
      categoria_id: movimiento?.categoria_id ?? categoria,
      metodo_pago_id: movimiento?.metodo_pago_id ?? null,
      pedido_id: movimiento?.pedido_id ?? iniciales?.pedido_id ?? null,
      tercero_id: movimiento?.tercero_id ?? null,
    })
    setArchivo(null)
    setErrorArchivo(null)
    setUuid(crypto.randomUUID())
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, categorias.data])

  const tipo = form.watch('tipo')
  const e = form.formState.errors
  const proveedores = useProveedoresParaGasto(abierta && tipo === 'gasto')
  const nombreProveedor = (id: number | null) => proveedores.data?.find((p) => p.id === id)?.nombre
  // Las ventas de feria se contabilizan solas, el pago de un pedido necesita saber cuál pedido,
  // y los ingredientes y empaques se registran en Compras (así entran al inventario).
  const opcionesCategoria = (categorias.data ?? []).filter(
    (c) =>
      c.tipo === tipo &&
      (c.id === movimiento?.categoria_id ||
        (c.activo && c.uso !== 'venta_feria' && c.uso !== 'compra' && (c.uso !== 'cobro_pedido' || verPedidos))),
  )
  const esCobroPedido = categorias.data?.find((c) => c.id === form.watch('categoria_id'))?.uso === 'cobro_pedido'
  const nombreCategoria = (id: number | null) => categorias.data?.find((c) => c.id === id)?.nombre
  const nombreMetodo = (id: number | null) => metodos.data?.find((m) => m.id === id)?.nombre
  const palabra = (t: TipoFinanciero) => (t === 'ingreso' ? 'ingreso' : 'gasto')

  const guardarConfirmado = () => {
    const d = confirmando!
    guardar.mutate(
      {
        id: movimiento?.id,
        tipo: d.tipo,
        fecha: d.fecha,
        valor: d.valor!,
        concepto: d.concepto,
        categoria_id: d.categoria_id,
        metodo_pago_id: d.metodo_pago_id,
        pedido_id: d.pedido_id,
        tercero_id: d.tipo === 'gasto' ? d.tercero_id : null,
        evento_id: movimiento?.evento_id ?? null,
        clientUuid: uuid,
        archivo,
      },
      {
        onSuccess: (r) => {
          const titulo = `${d.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'} guardado: ${formatoPesos(d.valor)} · ${nombreCategoria(d.categoria_id)}.`
          if (r.comprobanteFallido) {
            toast.warning(`${titulo} El comprobante NO se pudo subir: ábrelo en la lista y vuelve a adjuntarlo.`, { duration: 12000 })
          } else {
            toast.success(titulo)
          }
          setConfirmando(null)
          alCambiar(false)
        },
      },
    )
  }

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo={movimiento ? `Editar ${palabra(movimiento.tipo)}` : `Registrar ${palabra(tipo ?? 'gasto')}`}
      >
        <form
          onSubmit={form.handleSubmit((d) => {
            if (esCobroPedido && d.pedido_id === null) {
              form.setError('pedido_id', { message: 'Elige el pedido que te están pagando. Si la venta no tiene pedido, créalo primero en Pedidos.' })
              return
            }
            setConfirmando(d)
          })}
          noValidate
        >
          <FieldGroup>
            {!movimiento && (
              <Controller
                control={form.control}
                name="tipo"
                render={({ field }) => (
                  <div role="radiogroup" aria-label="Tipo de registro" className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ['ingreso', 'Ingreso', ArrowDownLeft, 'text-success'],
                        ['gasto', 'Gasto', ArrowUpRight, 'text-destructive'],
                      ] as const
                    ).map(([valor, texto, Icono, color]) => (
                      <button
                        key={valor}
                        type="button"
                        role="radio"
                        aria-checked={field.value === valor}
                        onClick={() => {
                          field.onChange(valor)
                          form.setValue('categoria_id', null)
                        }}
                        className={cn(
                          'flex min-h-12 items-center justify-center gap-2 rounded-xl border font-medium',
                          field.value === valor ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-border hover:bg-muted',
                        )}
                      >
                        <Icono className={cn('size-5', color)} aria-hidden="true" />
                        {texto}
                      </button>
                    ))}
                  </div>
                )}
              />
            )}
            <Controller
              control={form.control}
              name="valor"
              render={({ field }) => (
                <Field data-invalid={Boolean(e.valor)}>
                  <FieldLabel htmlFor="fn-valor">Valor</FieldLabel>
                  <CampoMoneda id="fn-valor" valor={field.value} alCambiar={field.onChange} aria-invalid={Boolean(e.valor)} className="text-lg" />
                  <FieldError errors={[e.valor]} />
                </Field>
              )}
            />
            <Field data-invalid={Boolean(e.concepto)}>
              <FieldLabel htmlFor="fn-concepto">Concepto</FieldLabel>
              <Input
                id="fn-concepto"
                placeholder={tipo === 'ingreso' ? 'Pago pedido #12' : 'Recibo de la energía'}
                aria-invalid={Boolean(e.concepto)}
                {...form.register('concepto')}
              />
              <FieldError errors={[e.concepto]} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Controller
                control={form.control}
                name="categoria_id"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.categoria_id)}>
                    <FieldLabel htmlFor="fn-categoria">Categoría</FieldLabel>
                    <Select value={field.value === null ? undefined : String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                      <SelectTrigger id="fn-categoria" className="w-full" aria-invalid={Boolean(e.categoria_id)}>
                        <SelectValue placeholder="Elige" />
                      </SelectTrigger>
                      <SelectContent>
                        {opcionesCategoria.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>
                            {c.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldError errors={[e.categoria_id]} />
                    {tipo === 'gasto' && !movimiento && (
                      <FieldDescription>
                        ¿Compraste ingredientes o empaques?{' '}
                        {tienePermiso(perfil, 'compras') ? (
                          <Link to="/compras/nueva" className="font-medium text-foreground underline underline-offset-4">
                            Regístralos en Compras
                          </Link>
                        ) : (
                          'Se registran en Compras'
                        )}
                        , para que entren al inventario.
                      </FieldDescription>
                    )}
                  </Field>
                )}
              />
              <Controller
                control={form.control}
                name="metodo_pago_id"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.metodo_pago_id)}>
                    <FieldLabel htmlFor="fn-metodo">Método de pago</FieldLabel>
                    <Select value={field.value === null ? undefined : String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                      <SelectTrigger id="fn-metodo" className="w-full" aria-invalid={Boolean(e.metodo_pago_id)}>
                        <SelectValue placeholder="Elige" />
                      </SelectTrigger>
                      <SelectContent>
                        {(metodos.data ?? [])
                          .filter((m) => m.activo || m.id === movimiento?.metodo_pago_id)
                          .map((m) => (
                            <SelectItem key={m.id} value={String(m.id)}>
                              {m.nombre}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <FieldError errors={[e.metodo_pago_id]} />
                  </Field>
                )}
              />
            </div>
            <AvisoSaldoPago
              metodoId={form.watch('metodo_pago_id') ?? null}
              valor={form.watch('valor') ?? null}
              habilitado={abierta && tipo === 'gasto' && !movimiento}
              fecha={form.watch('fecha') || null}
            />
            {tipo === 'gasto' && (
              <Controller
                control={form.control}
                name="tercero_id"
                render={({ field }) => (
                  <Field>
                    <FieldLabel htmlFor="fn-tercero">¿A quién se le pagó? (opcional)</FieldLabel>
                    <div className="flex gap-2">
                      <div className="min-w-0 flex-1">
                        <SelectorBuscable
                          id="fn-tercero"
                          opciones={(proveedores.data ?? []).map((p) => ({ valor: String(p.id), texto: p.nombre }))}
                          valor={field.value === null ? null : String(field.value)}
                          alCambiar={(v) => field.onChange(Number(v))}
                          marcador="No sé o no aplica"
                          etiquetaBuscar="Buscar proveedor"
                        />
                      </div>
                      {field.value !== null && (
                        <Button type="button" variant="ghost" onClick={() => field.onChange(null)}>
                          Quitar
                        </Button>
                      )}
                    </div>
                    <FieldDescription>Si lo sabes, elige el proveedor. Si no, déjalo así: se puede completar después.</FieldDescription>
                  </Field>
                )}
              />
            )}
            <Field data-invalid={Boolean(e.fecha)}>
              <FieldLabel htmlFor="fn-fecha">Fecha</FieldLabel>
              <Input id="fn-fecha" type="date" max={hoyBogota()} {...form.register('fecha')} />
              <FieldError errors={[e.fecha]} />
            </Field>
            {verPedidos && (
              <Controller
                control={form.control}
                name="pedido_id"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.pedido_id)}>
                    <FieldLabel htmlFor="fn-pedido">{esCobroPedido ? 'Pedido que te están pagando' : 'Pedido relacionado (opcional)'}</FieldLabel>
                    <Select
                      value={field.value === null ? NINGUNO : String(field.value)}
                      onValueChange={(v) => {
                        form.clearErrors('pedido_id')
                        field.onChange(v === NINGUNO ? null : Number(v))
                      }}
                    >
                      <SelectTrigger id="fn-pedido" className="w-full" aria-invalid={Boolean(e.pedido_id)}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NINGUNO}>Ninguno</SelectItem>
                        {(pedidos.data ?? []).slice(0, 50).map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>
                            #{p.id} · {p.cliente} · {formatoPesos(p.total)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldError errors={[e.pedido_id]} />
                  </Field>
                )}
              />
            )}
            {!movimiento && (
              <Field data-invalid={Boolean(errorArchivo)}>
                <FieldLabel>Comprobante (opcional)</FieldLabel>
                <CampoComprobante archivo={archivo} alCambiar={setArchivo} alError={setErrorArchivo} />
                {errorArchivo ? <FieldError>{errorArchivo}</FieldError> : <FieldDescription>Foto o PDF de hasta 10 MB. Solo lo ve la administración y quien lo sube.</FieldDescription>}
              </Field>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
                Cancelar
              </Button>
              <Button type="submit">Revisar</Button>
            </div>
          </FieldGroup>
        </form>
      </HojaFormulario>
      <ConfirmarAccion
        abierta={confirmando !== null}
        alCambiar={(v) => !v && setConfirmando(null)}
        titulo={confirmando ? `¿${movimiento ? 'Guardar cambios del' : 'Registrar este'} ${palabra(confirmando.tipo)}?` : ''}
        textoConfirmar={archivo ? 'Guardar y subir comprobante' : 'Guardar'}
        pendiente={guardar.isPending}
        error={guardar.isError ? mensajeError(guardar.error) : null}
        alConfirmar={guardarConfirmado}
        descripcion={
          confirmando ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-foreground">
              <dt className="text-muted-foreground">Tipo</dt>
              <dd className={cn('font-semibold', confirmando.tipo === 'ingreso' ? 'text-success' : 'text-destructive')}>
                {confirmando.tipo === 'ingreso' ? 'Ingreso (entra dinero)' : 'Gasto (sale dinero)'}
              </dd>
              <dt className="text-muted-foreground">Valor</dt>
              <dd className="font-semibold">{formatoPesos(confirmando.valor)}</dd>
              <dt className="text-muted-foreground">Concepto</dt>
              <dd>{confirmando.concepto}</dd>
              <dt className="text-muted-foreground">Categoría</dt>
              <dd>{nombreCategoria(confirmando.categoria_id)}</dd>
              <dt className="text-muted-foreground">Pago</dt>
              <dd>{nombreMetodo(confirmando.metodo_pago_id)}</dd>
              <dt className="text-muted-foreground">Fecha</dt>
              <dd>{formatoFecha(confirmando.fecha, 'larga')}</dd>
              {confirmando.tipo === 'gasto' && confirmando.tercero_id !== null && (
                <>
                  <dt className="text-muted-foreground">Se le pagó a</dt>
                  <dd>{nombreProveedor(confirmando.tercero_id)}</dd>
                </>
              )}
              {confirmando.pedido_id && (
                <>
                  <dt className="text-muted-foreground">Pedido</dt>
                  <dd>#{confirmando.pedido_id}</dd>
                </>
              )}
              {archivo && (
                <>
                  <dt className="text-muted-foreground">Comprobante</dt>
                  <dd className="truncate">{archivo.name}</dd>
                </>
              )}
            </dl>
          ) : null
        }
      />
    </>
  )
}
