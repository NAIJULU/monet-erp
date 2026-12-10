import { Plus, Refrigerator } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NOMBRE_USO, porDepreciar, textoVidaUtil, type UsoEquipo } from '@/lib/estados'
import { formatoCosto, formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import type { Equipo } from '@/lib/impuestos'
import { useGuardarEquipo, type DatosEquipo } from '@/lib/queries/estados'
import { useEquipos } from '@/lib/queries/impuestos'
import { contar } from '@/lib/texto'
import { Pastillas } from './Pastillas'

/** Un equipo activo al que le falta la vida útil: todavía no se deprecia. */
export const sinVidaUtil = (e: Equipo) => e.estado === 'activo' && e.vida_util_meses === null

/**
 * Los equipos de la empresa (congeladores, máquinas): lo que costaron, en cuánto
 * tiempo se desgastan y cuánto llevan desgastado. El desgaste se registra al cerrar cada mes.
 */
export function Equipos({ edita }: { edita: boolean }) {
  const equipos = useEquipos()
  const [hoja, setHoja] = useState<Equipo | 'nuevo' | null>(null)
  if (equipos.isPending) return <ListaCargando />
  if (equipos.isError) return <ErrorCarga error={equipos.error} alReintentar={() => equipos.refetch()} />

  const activos = equipos.data.filter((e) => e.estado === 'activo')
  const porDefinir = activos.filter(sinVidaUtil).length
  const agregar = edita && (
    <Button variant="outline" className="self-start" onClick={() => setHoja('nuevo')}>
      <Plus data-icon="inline-start" />
      Agregar un equipo que ya tenías
    </Button>
  )
  return (
    <div className="flex flex-col gap-3">
      {equipos.data.length === 0 ? (
        <EstadoVacio
          icono={Refrigerator}
          titulo="Todavía no hay equipos"
          descripcion="Cuando se compre un congelador, una máquina o un mueble, se registra en Compras con «Agregar un equipo» y aparece aquí."
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {contar(activos.length, 'equipo', 'equipos')} por {formatoPesos(activos.reduce((t, e) => t + e.costo, 0))}. Son de la empresa: no
            cuentan como gasto del mes en que se compraron, sino que se desgastan poco a poco. El desgaste (depreciación) de cada mes se registra
            solo al cerrar el mes.
            {porDefinir > 0 &&
              ` ${porDefinir === 1 ? 'A un equipo le falta' : `A ${porDefinir} equipos les falta`} la vida útil: mientras tanto no se desgasta en los libros.`}
          </p>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" aria-label="Equipos">
            {equipos.data.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={e.estado === 'anulado' ? 'truncate font-medium line-through' : 'truncate font-medium'}>{e.descripcion}</span>
                    {e.estado === 'anulado' && <Badge variant="neutral">{e.compra_id ? 'Compra anulada' : 'Quitado'}</Badge>}
                    {sinVidaUtil(e) && <Badge variant="warning">Vida útil por definir</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {[formatoFecha(e.fecha_compra), e.proveedor, e.compra_id ? null : 'Ya se tenía', e.cuenta].filter(Boolean).join(' · ')}
                    {e.compra_id && (
                      <>
                        {' · '}
                        <Link to={`/compras/${e.compra_id}`} className="underline underline-offset-4">
                          Compra #{e.compra_id}
                        </Link>
                      </>
                    )}
                  </p>
                  {e.estado === 'activo' && e.vida_util_meses !== null && (
                    <p className="text-sm text-muted-foreground">
                      {textoVidaUtil(e.vida_util_meses)}
                      {e.uso ? ` · ${NOMBRE_USO[e.uso]}` : ''} · Desgastado {formatoCosto(e.depreciado)} · Falta {formatoCosto(porDepreciar(e))}
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-semibold tabular-nums">{formatoPesos(e.costo)}</span>
                {edita && e.estado === 'activo' && (
                  <Button size="sm" variant="outline" onClick={() => setHoja(e)} aria-label={`${sinVidaUtil(e) ? 'Definir' : 'Editar'} ${e.descripcion}`}>
                    {sinVidaUtil(e) ? 'Definir' : 'Editar'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {agregar}
      <FormularioEquipo abierta={hoja !== null} alCambiar={(v) => !v && setHoja(null)} equipo={hoja === 'nuevo' ? null : hoja} />
    </div>
  )
}

const USOS = (Object.keys(NOMBRE_USO) as UsoEquipo[]).map((u) => [u, NOMBRE_USO[u]] as const)

function FormularioEquipo({ abierta, alCambiar, equipo }: { abierta: boolean; alCambiar: (v: boolean) => void; equipo: Equipo | null }) {
  const guardar = useGuardarEquipo()
  const [descripcion, setDescripcion] = useState('')
  const [fecha, setFecha] = useState('')
  const [costo, setCosto] = useState<number | null>(null)
  const [vida, setVida] = useState<number | null>(null)
  const [uso, setUso] = useState<UsoEquipo | ''>('')
  const [residual, setResidual] = useState<number | null>(0)
  const [inicio, setInicio] = useState('')
  const [inicial, setInicial] = useState<number | null>(0)
  const [intentado, setIntentado] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setDescripcion(equipo?.descripcion ?? '')
    setFecha(equipo?.fecha_compra ?? '')
    setCosto(equipo?.costo ?? null)
    setVida(equipo?.vida_util_meses ?? null)
    setUso(equipo?.uso ?? '')
    setResidual(equipo?.valor_residual ?? 0)
    setInicio(equipo?.inicio_depreciacion ?? '')
    setInicial(equipo?.depreciacion_inicial ?? 0)
    setIntentado(false)
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, equipo?.id])

  // Qué es y cuánto costó solo se escribe en los equipos agregados a mano que aún no se han desgastado.
  const aMano = equipo === null || equipo.compra_id === null
  const editaBase = equipo === null || (aMano && equipo.meses_depreciados === 0)
  const costoFinal = editaBase ? costo : (equipo?.costo ?? null)
  const fechaFinal = editaBase ? fecha : (equipo?.fecha_compra ?? '')

  const errores = {
    descripcion: editaBase && !descripcion.trim() ? 'Escribe qué equipo es.' : null,
    fecha: editaBase && !fecha ? 'Escribe cuándo se compró.' : editaBase && fecha > hoyBogota() ? 'La fecha no puede ser futura.' : null,
    costo: editaBase && (!costo || costo <= 0) ? 'Escribe cuánto costó.' : null,
    vida:
      vida !== null && (!Number.isInteger(vida) || vida < 1 || vida > 1200)
        ? 'Escribe la vida útil en meses (por ejemplo 60).'
        : (vida === null) !== (uso === '')
          ? 'Escribe la vida útil y para qué se usa, o deja las dos sin llenar.'
          : null,
    valores:
      (residual ?? 0) < 0 || (inicial ?? 0) < 0
        ? 'Los valores no pueden ser negativos.'
        : costoFinal !== null && (residual ?? 0) + (inicial ?? 0) > costoFinal
          ? 'El valor final y lo ya desgastado no pueden pasar del costo.'
          : null,
    inicio: inicio && fechaFinal && inicio < fechaFinal ? 'El desgaste no puede empezar antes de la compra.' : null,
  }
  const valido = Object.values(errores).every((e) => e === null)

  const enviar = (datos: DatosEquipo, mensaje: string) =>
    guardar.mutate(
      { id: equipo?.id ?? null, datos },
      {
        onSuccess: () => {
          toast.success(mensaje)
          alCambiar(false)
        },
      },
    )

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo={equipo ? equipo.descripcion : 'Equipo que ya tenías'}
      descripcion={
        equipo
          ? `Costó ${formatoPesos(equipo.costo)} el ${formatoFecha(equipo.fecha_compra)}.`
          : 'Para un equipo comprado antes de llevar las compras en la app. No genera comprobante: su valor entra con la apertura (Configuración › Arranque).'
      }
    >
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          setIntentado(true)
          if (!valido) return
          enviar(
            {
              ...(editaBase ? { descripcion: descripcion.trim(), fecha_compra: fecha, costo: costo! } : {}),
              vida_util_meses: vida,
              uso: uso === '' ? null : uso,
              valor_residual: residual ?? 0,
              inicio_depreciacion: inicio || null,
              depreciacion_inicial: inicial ?? 0,
            },
            'Equipo guardado.',
          )
        }}
      >
        <FieldGroup>
          {editaBase && (
            <>
              <Field data-invalid={intentado && errores.descripcion !== null}>
                <FieldLabel htmlFor="eq-descripcion">Qué equipo es</FieldLabel>
                <Input id="eq-descripcion" value={descripcion} maxLength={120} placeholder="Ej. Congelador horizontal" onChange={(e) => setDescripcion(e.target.value)} />
                {intentado && errores.descripcion && <FieldError>{errores.descripcion}</FieldError>}
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={intentado && errores.fecha !== null}>
                  <FieldLabel htmlFor="eq-fecha">Cuándo se compró</FieldLabel>
                  <Input id="eq-fecha" type="date" value={fecha} max={hoyBogota()} onChange={(e) => setFecha(e.target.value)} />
                  {intentado && errores.fecha && <FieldError>{errores.fecha}</FieldError>}
                </Field>
                <Field data-invalid={intentado && errores.costo !== null}>
                  <FieldLabel htmlFor="eq-costo">Cuánto costó</FieldLabel>
                  <CampoMoneda id="eq-costo" valor={costo} alCambiar={setCosto} />
                  {intentado && errores.costo && <FieldError>{errores.costo}</FieldError>}
                </Field>
              </div>
            </>
          )}
          <Field data-invalid={intentado && errores.vida !== null}>
            <FieldLabel htmlFor="eq-vida">Vida útil</FieldLabel>
            <CampoCantidad id="eq-vida" valor={vida} alCambiar={setVida} decimales={0} sufijo="meses" />
            <FieldDescription>
              En cuántos meses se desgasta (5 años son 60 meses). La define quien lleva la contabilidad. Sin vida útil, el equipo no se desgasta en
              los libros.
            </FieldDescription>
            {intentado && errores.vida && <FieldError>{errores.vida}</FieldError>}
          </Field>
          <Field>
            <FieldLabel>Para qué se usa</FieldLabel>
            <Pastillas
              etiqueta="Para qué se usa"
              envuelve
              opciones={[...USOS, ['', 'Por definir'] as const]}
              valor={uso}
              alCambiar={setUso}
            />
            <FieldDescription>De producción: congeladores y máquinas de la planta. De administración y ventas: lo demás.</FieldDescription>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={intentado && errores.valores !== null}>
              <FieldLabel htmlFor="eq-residual">Valor al final de su vida</FieldLabel>
              <CampoMoneda id="eq-residual" valor={residual} alCambiar={setResidual} />
              <FieldDescription>Lo que valdría al terminar. Normalmente cero.</FieldDescription>
            </Field>
            <Field data-invalid={intentado && errores.inicio !== null}>
              <FieldLabel htmlFor="eq-inicio">Se desgasta desde</FieldLabel>
              <Input id="eq-inicio" type="date" value={inicio} min={fechaFinal || undefined} onChange={(e) => setInicio(e.target.value)} />
              <FieldDescription>Vacío: desde el mes de la compra.</FieldDescription>
              {intentado && errores.inicio && <FieldError>{errores.inicio}</FieldError>}
            </Field>
          </div>
          {aMano && (
            <Field data-invalid={intentado && errores.valores !== null}>
              <FieldLabel htmlFor="eq-inicial">Ya desgastado antes de llevarlo en la app</FieldLabel>
              <CampoMoneda id="eq-inicial" valor={inicial} alCambiar={setInicial} />
              <FieldDescription>Lo que ya traía de depreciación acumulada. Cero si es nuevo.</FieldDescription>
            </Field>
          )}
          {intentado && errores.valores && <FieldError>{errores.valores}</FieldError>}
          {equipo && equipo.meses_depreciados > 0 && (
            <p className="text-sm text-muted-foreground">
              Lleva {contar(equipo.meses_depreciados, 'mes', 'meses')} de desgaste registrado ({formatoCosto(equipo.depreciado)}). Un cambio aquí
              reparte lo que falta en los meses que quedan; los meses cerrados no se tocan.
            </p>
          )}
          <PieFormulario
            pendiente={guardar.isPending}
            error={guardar.error}
            alCancelar={() => alCambiar(false)}
            extra={
              equipo && aMano ? (
                <Button type="button" variant="ghost" className="text-destructive" disabled={guardar.isPending} onClick={() => enviar({ anular: true }, 'Equipo quitado.')}>
                  Quitar el equipo
                </Button>
              ) : null
            }
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
