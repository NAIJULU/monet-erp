import { CalendarDays, CircleCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import { esAdmin } from '@/lib/permisos'
import { useAjustesContables, useColaPendiente } from '@/lib/queries/contabilidad'
import { usePedidosPorCobrar } from '@/lib/queries/conciliacion'
import { usePorConfirmar } from '@/lib/queries/correo'
import { useMarcarDia, useSeguimiento } from '@/lib/queries/seguimiento'
import { useSaldosTesoreria } from '@/lib/queries/tesoreria'
import {
  estadoDia,
  NOMBRE_ESTADO_DIA,
  pideRevision,
  rangoSeguimiento,
  resumenDia,
  type DiaSeguimiento,
  type EstadoDia,
  type MarcaDia,
} from '@/lib/seguimiento'
import { efectivoPorConsignar } from '@/lib/tesoreria'
import { Pastillas } from './Pastillas'

const TONO: Record<EstadoDia, 'success' | 'secondary' | 'warning' | 'outline'> = {
  revisado: 'success',
  sin_movimiento: 'secondary',
  con_registros: 'warning',
  sin_registros: 'outline',
}

/**
 * Lo que se registró cada día desde que empezó la contabilidad, para ver que no
 * falte nada. La administración marca cada día como revisado o sin movimiento.
 */
export function Seguimiento() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const ajustes = useAjustesContables()
  const hoy = hoyBogota()
  const rango = ajustes.data ? rangoSeguimiento(ajustes.data.fecha_inicio_contable, hoy) : null
  const seguimiento = useSeguimiento(rango, Boolean(ajustes.data))
  const [filtro, setFiltro] = useState<'pendientes' | 'todos'>('pendientes')
  const [marcando, setMarcando] = useState<DiaSeguimiento | null>(null)

  if (ajustes.isPending) return <ListaCargando />
  if (ajustes.isError) return <ErrorCarga error={ajustes.error} alReintentar={() => ajustes.refetch()} />
  if (!ajustes.data) return null

  if (!rango) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="size-5 text-primary" />
            Seguimiento diario
          </CardTitle>
          <CardDescription>
            La contabilidad empieza el {formatoFecha(ajustes.data.fecha_inicio_contable, 'larga')}. Desde ese día verás aquí lo que se
            registra cada día.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const dias = seguimiento.data?.dias ?? []
  const porRevisar = dias.filter(pideRevision)
  const visibles = filtro === 'pendientes' ? porRevisar : dias

  return (
    <div className="flex flex-col gap-4">
      <LoPendiente />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="size-5 text-primary" />
            Día por día
          </CardTitle>
          <CardDescription>
            Lo registrado cada día desde el {formatoFecha(rango.desde)}: ventas, cobros, gastos, compras, producción, mermas y cierres de caja.
            {admin && ' Marca cada día como revisado o, si no se trabajó, sin movimiento.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Pastillas
            etiqueta="Qué días mostrar"
            envuelve
            opciones={[
              ['pendientes', `Por revisar (${porRevisar.length})`],
              ['todos', 'Todos'],
            ]}
            valor={filtro}
            alCambiar={setFiltro}
          />
          {seguimiento.isPending ? (
            <ListaCargando />
          ) : seguimiento.isError ? (
            <ErrorCarga error={seguimiento.error} alReintentar={() => seguimiento.refetch()} />
          ) : visibles.length === 0 ? (
            <p className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
              <CircleCheck className="size-4 text-success" />
              {filtro === 'pendientes' ? 'Todos los días están revisados.' : 'No hay días para mostrar.'}
            </p>
          ) : (
            <ul className="divide-y divide-border" aria-label="Días">
              {visibles.map((d) => (
                <FilaDia key={d.fecha} dia={d} admin={admin} alMarcar={() => setMarcando(d)} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <MarcarDia dia={marcando} alCerrar={() => setMarcando(null)} />
    </div>
  )
}

function FilaDia({ dia, admin, alMarcar }: { dia: DiaSeguimiento; admin: boolean; alMarcar: () => void }) {
  const estado = estadoDia(dia)
  const resumen = resumenDia(dia)
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span className="first-letter:uppercase">{formatoFecha(dia.fecha, 'larga')}</span>
          <Badge variant={TONO[estado]}>{NOMBRE_ESTADO_DIA[estado]}</Badge>
        </p>
        {resumen.length === 0 ? (
          <p className="text-sm text-muted-foreground">No se registró nada.</p>
        ) : (
          <p className="text-sm text-muted-foreground">{resumen.join(' · ')}</p>
        )}
        {dia.arqueos === 0 && resumen.length > 0 && <p className="text-sm text-warning">No se registró el cierre de caja.</p>}
        {dia.marca && (
          <p className="text-xs text-muted-foreground">
            {NOMBRE_ESTADO_DIA[dia.marca.estado]}
            {dia.marca.por ? ` por ${dia.marca.por}` : ''}
            {dia.marca.nota ? `: «${dia.marca.nota}»` : ''}
          </p>
        )}
      </div>
      {admin && (
        <Button variant="outline" size="sm" className="shrink-0" onClick={alMarcar}>
          {dia.marca ? 'Cambiar' : 'Marcar'}
        </Button>
      )}
    </li>
  )
}

function MarcarDia({ dia, alCerrar }: { dia: DiaSeguimiento | null; alCerrar: () => void }) {
  const marcar = useMarcarDia()
  const [estado, setEstado] = useState<MarcaDia | null>(null)
  const [nota, setNota] = useState('')

  // Al abrir un día se parte de su marca.
  useEffect(() => {
    if (!dia) return
    setEstado(dia.marca?.estado ?? (resumenDia(dia).length > 0 ? 'revisado' : 'sin_movimiento'))
    setNota(dia.marca?.nota ?? '')
    marcar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dia?.fecha])

  const guardar = (e: MarcaDia | null) =>
    marcar.mutate(
      { fecha: dia!.fecha, estado: e, nota },
      {
        onSuccess: () => {
          toast.success(e ? `Día marcado: ${NOMBRE_ESTADO_DIA[e].toLowerCase()}.` : 'Marca quitada.')
          alCerrar()
        },
      },
    )

  return (
    <HojaFormulario
      abierta={dia !== null}
      alCambiar={(v) => !v && alCerrar()}
      titulo={dia ? `Marcar el ${formatoFecha(dia.fecha)}` : 'Marcar el día'}
      descripcion={dia ? resumenDia(dia).join(' · ') || 'Ese día no se registró nada.' : undefined}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (estado) guardar(estado)
        }}
      >
        <Field>
          <FieldLabel>¿Cómo quedó el día?</FieldLabel>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="¿Cómo quedó el día?">
            {(
              [
                ['revisado', 'Revisado', 'Está todo registrado.'],
                ['sin_movimiento', 'Sin movimiento', 'No se trabajó ese día.'],
              ] as const
            ).map(([valor, nombre, ayuda]) => (
              <Button
                key={valor}
                type="button"
                role="radio"
                aria-checked={estado === valor}
                variant={estado === valor ? 'default' : 'outline'}
                className="h-auto flex-col items-start justify-start gap-0.5 py-2 text-left whitespace-normal"
                onClick={() => setEstado(valor)}
              >
                <span className="font-medium">{nombre}</span>
                <span className="text-xs font-normal opacity-80">{ayuda}</span>
              </Button>
            ))}
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="seg-nota">Nota (opcional)</FieldLabel>
          <Textarea id="seg-nota" rows={2} maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} />
        </Field>
        {marcar.isError && <FieldError>{mensajeError(marcar.error)}</FieldError>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {dia?.marca && (
            <Button type="button" variant="ghost" disabled={marcar.isPending} onClick={() => guardar(null)}>
              Quitar la marca
            </Button>
          )}
          <Button type="button" variant="outline" onClick={alCerrar}>
            Cancelar
          </Button>
          <Button type="submit" disabled={!estado || marcar.isPending}>
            Guardar
          </Button>
        </div>
      </form>
    </HojaFormulario>
  )
}

/** Lo que espera a alguien, sin importar el día: cada punto lleva a su pantalla. */
function LoPendiente() {
  const ajustes = useAjustesContables()
  const cola = useColaPendiente()
  const facturas = usePorConfirmar()
  const porCobrar = usePedidosPorCobrar(true)
  const saldos = useSaldosTesoreria()

  const fondo = ajustes.data?.fondo_caja ?? 0
  const efectivo = (saldos.data ?? [])
    .filter((s) => s.tipo === 'caja' && s.activo)
    .reduce((suma, c) => suma + efectivoPorConsignar({ saldoCorte: c.saldo_corte, salidasDespues: c.salidas_despues_corte, fondo }), 0)
  const cobrar = (porCobrar.data ?? []).filter((p) => p.saldo > 0)

  const puntos: { clave: string; texto: string; enlace: string; hay: boolean }[] = [
    {
      clave: 'cola',
      hay: (cola.data?.length ?? 0) > 0,
      texto: `${cola.data?.length ?? 0} por contabilizar`,
      enlace: '/contabilidad',
    },
    {
      clave: 'facturas',
      hay: (facturas.data ?? 0) > 0,
      texto: `${facturas.data ?? 0} ${facturas.data === 1 ? 'factura' : 'facturas'} por confirmar`,
      enlace: '/compras?ver=por_confirmar',
    },
    {
      clave: 'cobrar',
      hay: cobrar.length > 0,
      texto: `${cobrar.length} ${cobrar.length === 1 ? 'pedido' : 'pedidos'} sin cobrar · ${formatoPesos(cobrar.reduce((s, p) => s + p.saldo, 0))}`,
      enlace: '/pedidos',
    },
    {
      clave: 'efectivo',
      hay: efectivo > 0,
      texto: `${formatoPesos(efectivo)} de efectivo sin consignar`,
      enlace: '/finanzas?vista=caja',
    },
  ]
  const hay = puntos.filter((p) => p.hay)
  const cargando = cola.isPending || facturas.isPending || saldos.isPending

  return (
    <Card>
      <CardHeader>
        <CardTitle>Lo pendiente</CardTitle>
        <CardDescription>Lo que espera a alguien, de cualquier día.</CardDescription>
      </CardHeader>
      <CardContent>
        {cargando ? (
          <ListaCargando filas={2} />
        ) : hay.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleCheck className="size-4 text-success" />
            No hay nada pendiente.
          </p>
        ) : (
          <ul className="divide-y divide-border text-sm" aria-label="Lo pendiente">
            {hay.map((p) => (
              <li key={p.clave}>
                <Link to={p.enlace} className="flex items-center justify-between gap-3 py-2 hover:underline">
                  <span>{p.texto}</span>
                  <span className="shrink-0 text-primary">Ver</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
