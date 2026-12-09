import { useEffect, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { formatoPesos } from '@/lib/formato'
import { textoTopeEfectivo } from '@/lib/impuestos'
import { useAvisoSaldoPago } from '@/lib/queries/tesoreria'

/**
 * Avisa, antes de guardar, que un pago deja la caja o el banco en negativo, o
 * que es un pago en efectivo por encima del tope. No bloquea: casi siempre
 * falta registrar plata que entró, y el pago grande ya se hizo.
 */
export function AvisoSaldoPago({
  metodoId,
  valor,
  habilitado = true,
  fecha = null,
}: {
  metodoId: number | null
  valor: number | null
  habilitado?: boolean
  /** La fecha del pago: el tope de efectivo depende de la UVT de ese año. */
  fecha?: string | null
}) {
  // Espera a que la persona termine de escribir el valor antes de preguntar.
  const [valorQuieto, setValorQuieto] = useState(valor)
  useEffect(() => {
    const espera = setTimeout(() => setValorQuieto(valor), 400)
    return () => clearTimeout(espera)
  }, [valor])

  const aviso = useAvisoSaldoPago(metodoId, valorQuieto, habilitado, fecha)
  if (!habilitado || !aviso.data || valorQuieto !== valor) return null
  const { cuenta, saldo, quedaNegativo, sobreTopeEfectivo, topeEfectivo } = aviso.data
  if (!quedaNegativo && !sobreTopeEfectivo) return null
  return (
    <>
      {quedaNegativo && (
        <Alert>
          <AlertDescription>
            {saldo === null
              ? `Con este pago, ${cuenta} queda en negativo según lo registrado.`
              : `En ${cuenta} hay ${formatoPesos(saldo)} según lo registrado: con este pago queda en negativo.`}{' '}
            Puedes guardarlo igual; si la plata sí estaba, revisa qué ingreso falta por registrar.
          </AlertDescription>
        </Alert>
      )}
      {sobreTopeEfectivo && (
        <Alert>
          <AlertDescription>{textoTopeEfectivo(topeEfectivo)}</AlertDescription>
        </Alert>
      )}
    </>
  )
}
