import { Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useResaltarNuevas } from '@/hooks/use-resaltar-nuevas'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { GastoEvento } from '@/lib/ferias'
import { formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import { descartar, encolarGasto, reintentar } from '@/lib/offline/cola'
import { avisarCola } from '@/lib/offline/useSincronizacion'
import { cn } from '@/lib/utils'
import { EstadoEnvio } from './EstadoEnvio'

const CATEGORIA_PREFERIDA = 'Ferias y eventos (stand, inscripción)'

export function GastosEvento({
  gastos,
  eventoId,
  usuarioId,
  categorias,
  metodos,
  puedeRegistrar,
  fechaPorDefecto,
  admin,
}: {
  gastos: GastoEvento[]
  eventoId: number
  usuarioId: string
  categorias: { id: number; nombre: string }[]
  metodos: { id: number; nombre: string }[]
  puedeRegistrar: boolean
  /** Hoy, o el día anterior que se esté cargando en el evento. */
  fechaPorDefecto: string
  admin: boolean
}) {
  const [abierta, setAbierta] = useState(false)
  const [descartando, setDescartando] = useState<GastoEvento | null>(null)
  const nuevas = useResaltarNuevas(gastos.map((g) => g.client_uuid))
  return (
    <div className="flex flex-col gap-3">
      {gastos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin gastos registrados{admin ? '' : ' por ti'} en este evento.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {gastos.map((g) => (
            <li key={g.client_uuid} className={cn('flex flex-col gap-2 px-3 py-3', nuevas.has(g.client_uuid) && 'fila-nueva')}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{g.concepto}</p>
                  <p className="text-sm text-muted-foreground">{formatoFecha(g.fecha)}</p>
                  <EstadoEnvio estado={g.estado} />
                </div>
                <span className="font-semibold text-destructive tabular-nums">−{formatoPesos(g.valor)}</span>
              </div>
              {g.estado === 'error' && (
                <div className="flex flex-col gap-2 rounded-lg bg-danger-soft/60 p-2 text-sm">
                  <p className="text-destructive">{g.error}</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={async () => (await reintentar(g.client_uuid), avisarCola())}>
                      <RotateCcw data-icon="inline-start" />
                      Reintentar
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDescartando(g)}>
                      <Trash2 data-icon="inline-start" />
                      Descartar
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {puedeRegistrar && (
        <Button variant="outline" className="self-start" onClick={() => setAbierta(true)}>
          <Plus data-icon="inline-start" />
          Registrar gasto del evento
        </Button>
      )}
      <FormularioGastoEvento
        abierta={abierta}
        alCambiar={setAbierta}
        eventoId={eventoId}
        usuarioId={usuarioId}
        categorias={categorias}
        metodos={metodos}
        fechaPorDefecto={fechaPorDefecto}
      />
      <ConfirmarAccion
        abierta={descartando !== null}
        alCambiar={(v) => !v && setDescartando(null)}
        titulo="¿Quitar este gasto del dispositivo?"
        descripcion="No llegó al servidor. Si lo quitas, no quedará registrado en ninguna parte."
        textoConfirmar="Quitar gasto"
        peligrosa
        alConfirmar={async () => {
          if (descartando) await descartar(descartando.client_uuid)
          setDescartando(null)
        }}
      />
    </div>
  )
}

function FormularioGastoEvento({
  abierta,
  alCambiar,
  eventoId,
  usuarioId,
  categorias,
  metodos,
  fechaPorDefecto,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  eventoId: number
  usuarioId: string
  categorias: { id: number; nombre: string }[]
  metodos: { id: number; nombre: string }[]
  fechaPorDefecto: string
}) {
  const [valor, setValor] = useState<number | null>(null)
  const [concepto, setConcepto] = useState('')
  const [categoria, setCategoria] = useState<number | null>(null)
  const [metodo, setMetodo] = useState<number | null>(null)
  const [fecha, setFecha] = useState(fechaPorDefecto)
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setValor(null)
    setConcepto('')
    setCategoria(categorias.find((c) => c.nombre === CATEGORIA_PREFERIDA)?.id ?? categorias[0]?.id ?? null)
    setMetodo(metodos[0]?.id ?? null)
    setFecha(fechaPorDefecto)
    setErrores({})
  }, [abierta, categorias, metodos, fechaPorDefecto])

  return (
    <>
      <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo="Gasto del evento" descripcion="Se guarda en el dispositivo y se envía cuando haya señal.">
        <form
          noValidate
          onSubmit={(ev) => {
            ev.preventDefault()
            const e: Record<string, string> = {}
            if (!valor || valor <= 0) e.valor = 'Escribe el valor.'
            if (!concepto.trim()) e.concepto = 'Describe el gasto.'
            if (!categoria) e.categoria = 'Elige la categoría.'
            if (!fecha) e.fecha = 'Elige la fecha.'
            else if (fecha > hoyBogota()) e.fecha = 'La fecha no puede ser futura.'
            setErrores(e)
            if (Object.keys(e).length) return
            // Sin diálogo de confirmación: el botón ya dice cuánto se registra y la fecha distinta se avisa encima.
            setGuardando(true)
            void encolarGasto(usuarioId, {
              client_uuid: crypto.randomUUID(),
              evento_id: eventoId,
              concepto: concepto.trim(),
              valor: valor!,
              categoria_id: categoria,
              metodo_pago_id: metodo,
              fecha,
            })
              .then(() => {
                avisarCola()
                toast.success(navigator.onLine ? 'Gasto registrado; enviando…' : 'Gasto guardado en este dispositivo. Se enviará al volver la señal.')
                alCambiar(false)
              })
              .catch(() => toast.error('No se pudo guardar el gasto en este dispositivo. Intenta de nuevo.'))
              .finally(() => setGuardando(false))
          }}
        >
          <FieldGroup>
            <Field data-invalid={Boolean(errores.valor)}>
              <FieldLabel htmlFor="ge-valor">Valor</FieldLabel>
              <CampoMoneda id="ge-valor" decimales={0} valor={valor} alCambiar={setValor} />
              {errores.valor && <FieldError>{errores.valor}</FieldError>}
            </Field>
            <Field data-invalid={Boolean(errores.concepto)}>
              <FieldLabel htmlFor="ge-concepto">Concepto</FieldLabel>
              <Input id="ge-concepto" value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Hielo, stand, transporte…" />
              {errores.concepto && <FieldError>{errores.concepto}</FieldError>}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field data-invalid={Boolean(errores.categoria)}>
                <FieldLabel htmlFor="ge-categoria">Categoría</FieldLabel>
                <Select value={categoria === null ? undefined : String(categoria)} onValueChange={(v) => setCategoria(Number(v))}>
                  <SelectTrigger id="ge-categoria" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {categorias.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errores.categoria && <FieldError>{errores.categoria}</FieldError>}
              </Field>
              <Field>
                <FieldLabel htmlFor="ge-metodo">Pago</FieldLabel>
                <Select value={metodo === null ? undefined : String(metodo)} onValueChange={(v) => setMetodo(Number(v))}>
                  <SelectTrigger id="ge-metodo" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {metodos.map((m) => (
                      <SelectItem key={m.id} value={String(m.id)}>
                        {m.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field data-invalid={Boolean(errores.fecha)}>
              <FieldLabel htmlFor="ge-fecha">Fecha</FieldLabel>
              <Input id="ge-fecha" type="date" max={hoyBogota()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
              {errores.fecha && <FieldError>{errores.fecha}</FieldError>}
            </Field>
            {fecha && fecha !== hoyBogota() && (
              <p className="text-sm text-muted-foreground">Queda con fecha {formatoFecha(fecha, 'larga')}.</p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={guardando}>
                {valor && valor > 0 ? `Registrar gasto de ${formatoPesos(valor)}` : 'Registrar gasto'}
              </Button>
            </div>
          </FieldGroup>
        </form>
      </HojaFormulario>
    </>
  )
}
