import { FilaPastillas, Pastilla } from '@/components/Pastilla'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { rangoPeriodo, type Periodo } from '@/lib/finanzas'
import { hoyBogota } from '@/lib/formato'

export type PeriodoExtendido = Periodo | 'hoy'
export interface Rango {
  desde: string
  hasta: string
}

const NOMBRES: Record<PeriodoExtendido, string> = {
  hoy: 'Hoy',
  semana: 'Últimos 7 días',
  mes: 'Este mes',
  mes_anterior: 'Mes anterior',
  personalizado: 'Elegir fechas',
}

export function rangoDe(periodo: Exclude<PeriodoExtendido, 'personalizado'>): Rango {
  return periodo === 'hoy' ? { desde: hoyBogota(), hasta: hoyBogota() } : rangoPeriodo(periodo)
}

/** Una fila de filtros de fecha, arriba del contenido que filtra. */
export function SelectorPeriodo({
  opciones,
  periodo,
  rango,
  alCambiar,
}: {
  opciones: PeriodoExtendido[]
  periodo: PeriodoExtendido
  rango: Rango
  alCambiar: (periodo: PeriodoExtendido, rango: Rango) => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <FilaPastillas etiqueta="Periodo">
        {opciones.map((p) => (
          <Pastilla key={p} activa={periodo === p} onClick={() => alCambiar(p, p === 'personalizado' ? rango : rangoDe(p))}>
            {NOMBRES[p]}
          </Pastilla>
        ))}
      </FilaPastillas>
      {periodo === 'personalizado' && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="periodo-desde">Desde</Label>
            <Input
              id="periodo-desde"
              type="date"
              value={rango.desde}
              max={rango.hasta}
              onChange={(e) => e.target.value && alCambiar('personalizado', { ...rango, desde: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="periodo-hasta">Hasta</Label>
            <Input
              id="periodo-hasta"
              type="date"
              value={rango.hasta}
              min={rango.desde}
              max={hoyBogota()}
              onChange={(e) => e.target.value && alCambiar('personalizado', { ...rango, hasta: e.target.value })}
            />
          </div>
        </div>
      )}
    </div>
  )
}
