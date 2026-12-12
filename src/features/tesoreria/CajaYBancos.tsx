import { useQueryClient } from '@tanstack/react-query'
import { ArrowRightLeft, Banknote, Coins, Download, Landmark, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorPeriodo, type PeriodoExtendido } from '@/components/SelectorPeriodo'
import { Button } from '@/components/ui/button'
import { DetalleMovimiento } from '@/features/finanzas/DetalleMovimiento'
import { FormularioFinanciero } from '@/features/finanzas/FormularioFinanciero'
import { usePerfil } from '@/lib/auth'
import { descargarCSV } from '@/lib/descargas'
import { rangoPeriodo, type MovimientoFinanciero } from '@/lib/finanzas'
import { formatoPesos } from '@/lib/formato'
import { editaContabilidad, esAdmin, tienePermiso, veContabilidad } from '@/lib/permisos'
import { useAjustesContables, useCuentasTesoreria } from '@/lib/queries/contabilidad'
import { useMovimientoFinanciero } from '@/lib/queries/finanzas'
import { CLAVES_TESORERIA, useSaldosTesoreria } from '@/lib/queries/tesoreria'
import { csvMovimientosTesoreria, efectivoPorConsignar, NOMBRE_TIPO_TESORERIA, type MovimientoTesoreria } from '@/lib/tesoreria'
import { cn } from '@/lib/utils'
import { DetalleTraslado } from './DetalleTraslado'
import { FormularioArqueo } from './FormularioArqueo'
import { FormularioConsignacion } from './FormularioConsignacion'
import { MovimientosCuenta } from './MovimientosCuenta'
import { MARCA } from '@/lib/marca'

/**
 * Cuánta plata hay en la caja y en el banco, y por qué. Desde aquí se registra
 * la consignación y se cuenta la caja. Cada persona ve las cuentas que la base
 * le deja ver: la operadora, solo la caja.
 */
export function CajaYBancos({ soloLectura = false }: { soloLectura?: boolean }) {
  const { data: perfil } = usePerfil()
  const qc = useQueryClient()
  const admin = esAdmin(perfil)
  const veLibros = veContabilidad(perfil)
  const puedeTodo = admin || editaContabilidad(perfil)
  const puedeRegistrar = !soloLectura && (puedeTodo || tienePermiso(perfil, 'finanzas'))
  const saldos = useSaldosTesoreria()
  const cuentas = useCuentasTesoreria()
  const ajustes = useAjustesContables()
  const [elegida, setElegida] = useState<number | null>(null)
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState(rangoPeriodo('mes'))
  const [consignando, setConsignando] = useState(false)
  const [contando, setContando] = useState(false)
  const [trasladoId, setTrasladoId] = useState<number | null>(null)
  const [movimientoId, setMovimientoId] = useState<number | null>(null)
  const [editando, setEditando] = useState<MovimientoFinanciero | null>(null)
  const movimiento = useMovimientoFinanciero(movimientoId)

  if (saldos.isPending) return <ListaCargando />
  if (saldos.isError) return <ErrorCarga error={saldos.error} alReintentar={() => saldos.refetch()} />
  const visibles = saldos.data.filter((s) => s.activo || s.saldo !== 0)
  if (visibles.length === 0) {
    return (
      <EstadoVacio
        icono={Landmark}
        titulo="Aún no hay cajas ni bancos"
        descripcion="Se crean en Contabilidad › Configuración › Caja y bancos."
      />
    )
  }

  const cuenta = visibles.find((s) => s.id === elegida) ?? visibles[0]
  const cajas = visibles.filter((s) => s.tipo === 'caja' && s.activo)
  const dias = ajustes.data?.dias_max_efectivo ?? 3
  const fondo = ajustes.data?.fondo_caja ?? 0
  const porConsignar = (id: number) => {
    const s = visibles.find((x) => x.id === id)
    return s && s.tipo === 'caja' ? efectivoPorConsignar({ saldoCorte: s.saldo_corte, salidasDespues: s.salidas_despues_corte, fondo }) : 0
  }

  const abrir = (m: MovimientoTesoreria) => {
    if (m.origen_tabla === 'traslados_tesoreria') setTrasladoId(m.origen_id)
    else if (m.origen_tabla === 'movimientos_financieros') setMovimientoId(m.origen_id)
  }

  const descargar = () => {
    const filas = qc.getQueryData<MovimientoTesoreria[]>(CLAVES_TESORERIA.movimientos(cuenta.id, rango.desde, rango.hasta))
    if (filas) descargarCSV(`${MARCA.prefijoArchivo}-${cuenta.nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${rango.desde}_a_${rango.hasta}.csv`, csvMovimientosTesoreria(filas))
  }

  return (
    <div className="flex flex-col gap-4">
      {puedeRegistrar && (
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button onClick={() => setConsignando(true)}>
            <ArrowRightLeft data-icon="inline-start" />
            Consignar
          </Button>
          {cajas.length > 0 && (
            <Button variant="outline" onClick={() => setContando(true)}>
              <Coins data-icon="inline-start" />
              Contar la caja
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Cuentas">
        {visibles.map((s) => {
          const viejo = porConsignar(s.id)
          const Icono = s.tipo === 'caja' ? Banknote : Landmark
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={cuenta.id === s.id}
              onClick={() => setElegida(s.id)}
              className={cn(
                'flex flex-col gap-1 rounded-2xl border bg-card p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                cuenta.id === s.id ? 'border-primary ring-1 ring-primary' : 'border-border hover:bg-muted/50',
              )}
            >
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Icono className="size-4" aria-hidden="true" />
                {s.nombre}
                {!s.activo && ' · inactiva'}
              </span>
              <span className={cn('text-2xl font-semibold tracking-tight tabular-nums', s.saldo < 0 && 'text-destructive')}>
                {formatoPesos(s.saldo)}
              </span>
              <span className="text-xs text-muted-foreground">{NOMBRE_TIPO_TESORERIA[s.tipo]}</span>
              {viejo > 0 && (
                <span className="mt-1 flex items-start gap-1.5 text-sm font-medium text-warning">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {formatoPesos(viejo)} llevan más de {dias} días sin consignar
                </span>
              )}
              {s.saldo < 0 && (
                <span className="mt-1 text-sm text-destructive">
                  El saldo no puede ser negativo: falta registrar plata que entró, o hay un gasto de más.
                </span>
              )}
            </button>
          )
        })}
      </div>
      {!veLibros && (
        <p className="-mt-2 text-xs text-muted-foreground">
          Es lo que debería haber según lo registrado por todo el equipo. El banco lo ve la administración.
        </p>
      )}

      <h2 className="font-heading text-lg font-semibold">Movimientos de {cuenta.nombre}</h2>
      <SelectorPeriodo
        opciones={['mes', 'mes_anterior', 'semana', 'personalizado']}
        periodo={periodo}
        rango={rango}
        alCambiar={(p, r) => {
          setPeriodo(p)
          setRango(r)
        }}
      />
      <MovimientosCuenta cuentaId={cuenta.id} desde={rango.desde} hasta={rango.hasta} verComprobante={veLibros} alAbrir={abrir} />
      <Button variant="outline" className="self-start" onClick={descargar}>
        <Download data-icon="inline-start" />
        Descargar movimientos
      </Button>

      <FormularioConsignacion
        abierta={consignando}
        alCambiar={setConsignando}
        cuentas={cuentas.data ?? []}
        saldos={visibles}
        puedeRetirar={puedeTodo}
      />
      <FormularioArqueo
        abierta={contando}
        alCambiar={setContando}
        caja={cuenta.tipo === 'caja' && cuenta.activo ? cuenta : (cajas[0] ?? null)}
      />
      <DetalleTraslado
        id={trasladoId}
        alCerrar={() => setTrasladoId(null)}
        cuentas={cuentas.data ?? []}
        usuarioId={perfil?.id}
        verSoportes={admin || veLibros}
        puedeAnular={!soloLectura && puedeTodo}
      />
      <DetalleMovimiento
        movimiento={movimientoId !== null ? (movimiento.data ?? null) : null}
        alCerrar={() => setMovimientoId(null)}
        puedeEditar={Boolean(
          !soloLectura && movimiento.data && (admin || (tienePermiso(perfil, 'finanzas') && movimiento.data.creado_por === perfil?.id)),
        )}
        puedeEliminar={!soloLectura && admin}
        alEditar={(m) => {
          setMovimientoId(null)
          setEditando(m)
        }}
      />
      <FormularioFinanciero abierta={editando !== null} alCambiar={(v) => !v && setEditando(null)} movimiento={editando ?? undefined} />
    </div>
  )
}
