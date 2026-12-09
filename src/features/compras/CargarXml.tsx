import { FileCheck2, FileUp } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { NOMBRE_DOCUMENTO, aNombreDeOtro, type FacturaLeida } from '@/lib/factura'
import { MAX_COMPROBANTE } from '@/lib/finanzas'
import { formatoCosto, formatoFecha } from '@/lib/formato'

/** La factura ya leída, con sus archivos listos para guardar. */
export interface FacturaCargada {
  factura: FacturaLeida
  /** El XML tal como llegó. */
  xml: Uint8Array
  /** El PDF que venía en el ZIP: queda como soporte de la compra. */
  pdf: File | null
}

/** «NIT 900123456-7» */
export function textoDocumento(e: FacturaLeida['emisor']): string {
  return `${NOMBRE_DOCUMENTO[e.tipo_documento]} ${e.numero_documento}${e.dv !== null && e.tipo_documento === 'NIT' ? `-${e.dv}` : ''}`
}

/**
 * Cargar la factura electrónica del proveedor (el XML o el ZIP del correo). El
 * archivo se lee aquí mismo, en el dispositivo; solo se guarda con la compra.
 */
export function CargarXml({
  cargada,
  alCargar,
  alQuitar,
  destacado = false,
}: {
  cargada: FacturaCargada | null
  alCargar: (f: FacturaCargada) => void
  /** Deja lo cargado como una compra a mano, para poder corregirla. */
  alQuitar: () => void
  /** Se llegó aquí a cargar la factura: el botón va de primero. */
  destacado?: boolean
}) {
  const id = useId()
  const ref = useRef<HTMLInputElement>(null)
  const [leyendo, setLeyendo] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const leer = async (archivo: File) => {
    setError(null)
    if (archivo.size > MAX_COMPROBANTE) return setError('El archivo pesa más de 10 MB.')
    setLeyendo(true)
    // El lector de facturas se descarga solo cuando hace falta.
    const { ErrorFactura, leerArchivoFactura } = await import('@/lib/ubl').catch(() => ({ ErrorFactura: null, leerArchivoFactura: null }))
    try {
      if (!leerArchivoFactura) throw new Error('sin lector')
      const r = leerArchivoFactura(new Uint8Array(await archivo.arrayBuffer()))
      alCargar({
        factura: r.factura,
        xml: r.xml,
        pdf: r.pdf ? new File([r.pdf.bytes as BlobPart], r.pdf.nombre, { type: 'application/pdf' }) : null,
      })
    } catch (e) {
      setError(
        ErrorFactura && e instanceof ErrorFactura
          ? e.message
          : 'No pude leer ese archivo. Revisa la conexión e inténtalo de nuevo, o registra la compra a mano.',
      )
    } finally {
      setLeyendo(false)
    }
  }

  const entrada = (
    <input
      ref={ref}
      id={id}
      type="file"
      aria-label="Archivo de la factura (XML o ZIP)"
      accept=".xml,.zip,application/xml,text/xml,application/zip,application/x-zip-compressed"
      className="sr-only"
      onChange={(ev) => {
        const f = ev.target.files?.[0] ?? null
        ev.target.value = ''
        if (f) void leer(f)
      }}
    />
  )

  if (cargada) {
    const f = cargada.factura
    const otro = aNombreDeOtro(f.adquirente, null)
    return (
      <Card aria-label="Factura cargada">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileCheck2 className="size-5 text-primary" aria-hidden="true" />
            Factura {f.numero}
          </CardTitle>
          <CardDescription>
            {f.emisor.nombre} · {textoDocumento(f.emisor)} · {formatoFecha(f.fecha, 'larga')}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Total</dt>
            <dd className="font-semibold tabular-nums">{formatoCosto(f.total)}</dd>
            {f.iva > 0 && (
              <>
                <dt className="text-muted-foreground">IVA incluido</dt>
                <dd className="tabular-nums">{formatoCosto(f.iva)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">A nombre de</dt>
            <dd>
              {f.adquirente.nombre ?? 'No lo dice'}
              {f.adquirente.numero_documento && otro !== 'consumidor_final' ? ` · ${f.adquirente.numero_documento}` : ''}
            </dd>
          </dl>
          {f.obsequios.length > 0 && (
            <p className="text-sm text-muted-foreground">
              No se cargó lo que venía sin costo: {f.obsequios.join(', ')}. Si entra al inventario, regístralo aparte.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            El proveedor, la fecha, el número y los valores son los de la factura. Si algo no está bien, quítala y registra la compra a mano.
            {cargada.pdf ? ' El PDF que venía en el ZIP queda como soporte.' : ''}
          </p>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={alQuitar}>
              Quitar la factura
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card aria-label="Cargar factura">
      <CardHeader>
        <CardTitle className="text-lg">{destacado ? 'Carga la factura del proveedor' : '¿Te mandaron la factura electrónica?'}</CardTitle>
        <CardDescription>
          Busca en el correo del proveedor el archivo XML o el ZIP, y cárgalo: la compra se llena sola y la factura queda guardada.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {entrada}
        <div>
          <Button type="button" variant={destacado ? 'default' : 'outline'} disabled={leyendo} onClick={() => ref.current?.click()}>
            <FileUp data-icon="inline-start" />
            {leyendo ? 'Leyendo la factura…' : 'Cargar factura (XML o ZIP)'}
          </Button>
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  )
}
