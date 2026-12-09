import { useEffect, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { formatoPesos } from '@/lib/formato'
import { useAvisoSaldoPago } from '@/lib/queries/tesoreria'

/**
 * Avisa, antes de guardar, que un pago deja la caja o el banco en negativo.
 * No bloquea: casi siempre falta registrar plata que entró.
 */
export function AvisoSaldoPago({
  metodoId,
  valor,
  habilitado = true,
}: {
  metodoId: number | null
  valor: number | null
  habilitado?: boolean
}) {
  // Espera a que la persona termine de escribir el valor antes de preguntar.
  const [valorQuieto, setValorQuieto] = useState(valor)
  useEffect(() => {
    const espera = setTimeout(() => setValorQuieto(valor), 400)
    return () => clearTimeout(espera)
  }, [valor])

  const aviso = useAvisoSaldoPago(metodoId, valorQuieto, habilitado)
  if (!habilitado || !aviso.data?.quedaNegativo || valorQuieto !== valor) return null
  const { cuenta, saldo } = aviso.data
  return (
    <Alert>
      <AlertDescription>
        {saldo === null
          ? `Con este pago, ${cuenta} queda en negativo según lo registrado.`
          : `En ${cuenta} hay ${formatoPesos(saldo)} según lo registrado: con este pago queda en negativo.`}{' '}
        Puedes guardarlo igual; si la plata sí estaba, revisa qué ingreso falta por registrar.
      </AlertDescription>
    </Alert>
  )
}
