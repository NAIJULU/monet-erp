import { useIsMutating } from '@tanstack/react-query'
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useEnLinea } from '@/hooks/use-en-linea'
import { useAuth } from '@/lib/auth'
import { useEstadoCola } from '@/lib/offline/hooks'
import { cn } from '@/lib/utils'

/**
 * Estado de guardado global. "Guardado" solo cuando no hay nada en curso ni en
 * la cola del dispositivo; nunca se da por guardado algo que Supabase no confirmó.
 * En reposo no se muestra nada: "Guardado" aparece unos segundos al terminar de
 * guardar y luego se oculta, para que el estado normal no compita con la pantalla.
 */
export function IndicadorSync({ className }: { className?: string }) {
  const enLinea = useEnLinea()
  const guardando = useIsMutating()
  const { sesion } = useAuth()
  const cola = useEstadoCola(sesion?.user.id)

  const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
  const estado =
    cola.errores > 0
      ? { icono: CloudAlert, texto: `${plural(cola.errores, 'registro falló', 'registros fallaron')}`, clase: 'bg-danger-soft text-destructive' }
      : !enLinea && cola.pendientes > 0
        ? { icono: CloudOff, texto: `Sin conexión · ${plural(cola.pendientes, 'pendiente', 'pendientes')}`, clase: 'bg-warning-soft text-warning' }
        : !enLinea
          ? { icono: CloudOff, texto: 'Sin conexión', clase: 'bg-warning-soft text-warning' }
          : cola.pendientes > 0
            ? { icono: CloudUpload, texto: `Sincronizando ${cola.pendientes}…`, clase: 'bg-info-soft text-info' }
            : guardando > 0
              ? { icono: Loader2, texto: 'Guardando…', clase: 'bg-info-soft text-info', girar: true }
              : { icono: CloudCheck, texto: 'Guardado', clase: 'bg-success-soft text-success' }
  const enReposo = estado.texto === 'Guardado'
  const [recienGuardado, setRecienGuardado] = useState(false)
  const anteriorEnReposo = useRef(true)
  useEffect(() => {
    if (enReposo && !anteriorEnReposo.current) {
      setRecienGuardado(true)
      const temporizador = setTimeout(() => setRecienGuardado(false), 2500)
      anteriorEnReposo.current = enReposo
      return () => clearTimeout(temporizador)
    }
    anteriorEnReposo.current = enReposo
  }, [enReposo])

  const Icono = estado.icono
  const contenido = (
    <>
      <Icono className={cn('size-4', 'girar' in estado && estado.girar && 'animate-spin')} aria-hidden="true" />
      {estado.texto}
    </>
  )
  const clases = cn('inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap', estado.clase, className)

  return (
    <span role="status" aria-live="polite">
      {enReposo && !recienGuardado ? null : cola.eventoConProblemas !== null && (cola.errores > 0 || cola.pendientes > 0) ? (
        <Link to={`/ferias/${cola.eventoConProblemas}`} className={cn(clases, 'hover:opacity-90')}>
          {contenido}
        </Link>
      ) : (
        <span className={clases}>{contenido}</span>
      )}
    </span>
  )
}
