import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Pastillas } from '@/features/contabilidad/Pastillas'
import { formatoFecha, hoyBogota } from '@/lib/formato'
import { useGuardarProveedor, type Proveedor } from '@/lib/queries/compras'
import { textoONulo } from '@/lib/texto'

const DOCUMENTOS = [
  ['NIT', 'NIT'],
  ['CC', 'Cédula'],
  ['CE', 'Cédula de extranjería'],
  ['PAS', 'Pasaporte'],
  ['OTRO', 'Otro'],
] as const

type Respuesta = 'si' | 'no' | 'nose'
const SI_NO = [
  ['si', 'Sí'],
  ['no', 'No'],
  ['nose', 'No sé'],
] as const

const aRespuesta = (v: boolean | null | undefined): Respuesta => (v === true ? 'si' : v === false ? 'no' : 'nose')
const aBooleano = (r: Respuesta): boolean | null => (r === 'si' ? true : r === 'no' ? false : null)

function Pregunta<T extends string>({
  texto,
  ayuda,
  opciones,
  valor,
  alCambiar,
}: {
  texto: string
  ayuda?: string
  opciones: readonly (readonly [T, string])[]
  valor: T
  alCambiar: (v: T) => void
}) {
  return (
    <Field>
      <FieldLabel>{texto}</FieldLabel>
      <Pastillas etiqueta={texto} opciones={opciones} valor={valor} alCambiar={alCambiar} />
      {ayuda && <FieldDescription>{ayuda}</FieldDescription>}
    </Field>
  )
}

/**
 * Crear un proveedor en plena compra, o completar los datos de uno que ya
 * existe. Basta el nombre; lo demás se responde con lo que se sepa.
 */
export function FormularioProveedor({
  abierta,
  alCambiar,
  nombreInicial = '',
  inicial,
  proveedor,
  alCrear,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  nombreInicial?: string
  /** Lo que ya se sabe de un proveedor nuevo (p. ej. por su factura electrónica). */
  inicial?: { tipo_documento: string; numero_documento: string; tipo_persona: 'natural' | 'juridica' | null; facturador_electronico: boolean }
  /** Con proveedor, el formulario completa sus datos en vez de crear uno. */
  proveedor?: Proveedor
  alCrear?: (id: number) => void
}) {
  const guardarProveedor = useGuardarProveedor()
  const [nombre, setNombre] = useState('')
  const [tipoDocumento, setTipoDocumento] = useState('NIT')
  const [numero, setNumero] = useState('')
  const [telefono, setTelefono] = useState('')
  const [persona, setPersona] = useState<'natural' | 'juridica' | 'nose'>('nose')
  const [factura, setFactura] = useState<Respuesta>('nose')
  const [declara, setDeclara] = useState<Respuesta>('nose')
  const [simple, setSimple] = useState<Respuesta>('nose')
  const [iva, setIva] = useState<Respuesta>('nose')
  const [rut, setRut] = useState<File | null>(null)
  const [rutFecha, setRutFecha] = useState('')
  const [errorRut, setErrorRut] = useState<string | null>(null)
  const [falta, setFalta] = useState<{ campo: 'nombre' | 'rut'; mensaje: string } | null>(null)

  useEffect(() => {
    if (!abierta) return
    setNombre(proveedor?.nombre ?? nombreInicial)
    setTipoDocumento(proveedor?.tipo_documento ?? inicial?.tipo_documento ?? 'NIT')
    setNumero(proveedor?.numero_documento ?? inicial?.numero_documento ?? '')
    setTelefono(proveedor?.telefono ?? '')
    setPersona(proveedor?.tipo_persona ?? inicial?.tipo_persona ?? 'nose')
    setFactura(aRespuesta(proveedor ? proveedor.facturador_electronico : inicial?.facturador_electronico))
    setDeclara(aRespuesta(proveedor?.declarante))
    setSimple(proveedor?.regimen === 'simple' ? 'si' : proveedor?.regimen === 'ordinario' ? 'no' : 'nose')
    setIva(aRespuesta(proveedor?.responsable_iva))
    setRut(null)
    setRutFecha('')
    setErrorRut(null)
    setFalta(null)
    guardarProveedor.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, nombreInicial, proveedor?.id, inicial?.numero_documento])

  const guardar = (ev: React.FormEvent) => {
    ev.preventDefault()
    ev.stopPropagation()
    if (nombre.trim().length < 2) return setFalta({ campo: 'nombre', mensaje: 'Escribe el nombre.' })
    if (rut && !rutFecha) return setFalta({ campo: 'rut', mensaje: 'Escribe la fecha que trae el RUT.' })
    if (rut && rutFecha > hoyBogota()) return setFalta({ campo: 'rut', mensaje: 'La fecha del RUT no puede ser futura.' })
    setFalta(null)
    guardarProveedor.mutate(
      {
        id: proveedor?.id ?? null,
        datos: {
          nombre: nombre.trim(),
          tipo_documento: textoONulo(numero) ? tipoDocumento : null,
          numero_documento: textoONulo(numero),
          telefono: textoONulo(telefono),
          tipo_persona: persona === 'nose' ? null : persona,
          facturador_electronico: aBooleano(factura),
          declarante: aBooleano(declara),
          regimen: simple === 'si' ? 'simple' : simple === 'no' ? 'ordinario' : null,
          responsable_iva: aBooleano(iva),
        },
        rut: rut ? { archivo: rut, fecha: rutFecha } : null,
      },
      {
        onSuccess: (r) => {
          if (r.rutFallido) {
            toast.warning(`Proveedor guardado: ${nombre.trim()}. El RUT NO se pudo subir: adjúntalo de nuevo desde sus datos.`, { duration: 12000 })
          } else {
            toast.success(`Proveedor guardado: ${nombre.trim()}.`)
          }
          alCrear?.(r.id)
          alCambiar(false)
        },
      },
    )
  }

  const documentoFijo = Boolean(proveedor?.numero_documento)

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo={proveedor ? `Datos de ${proveedor.nombre}` : 'Proveedor nuevo'}
      descripcion={
        proveedor
          ? 'Completa lo que ya sepas. Lo que respondas «No sé» se puede completar después.'
          : 'La persona o el negocio al que le compraste. Con el nombre basta; lo demás, si lo sabes.'
      }
    >
      <form onSubmit={guardar} noValidate>
        <FieldGroup>
          {!proveedor && (
            <Field data-invalid={falta?.campo === 'nombre'}>
              <FieldLabel htmlFor="prov-nombre">Nombre</FieldLabel>
              <Input
                id="prov-nombre"
                value={nombre}
                maxLength={120}
                onChange={(ev) => setNombre(ev.target.value)}
                aria-invalid={falta?.campo === 'nombre'}
              />
              {falta?.campo === 'nombre' && <FieldError>{falta.mensaje}</FieldError>}
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="prov-tipo-doc">Documento (opcional)</FieldLabel>
              <Select value={tipoDocumento} onValueChange={setTipoDocumento} disabled={documentoFijo}>
                <SelectTrigger id="prov-tipo-doc" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOCUMENTOS.map(([v, t]) => (
                    <SelectItem key={v} value={v}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="prov-numero">Número</FieldLabel>
              <Input
                id="prov-numero"
                value={numero}
                maxLength={30}
                inputMode="numeric"
                disabled={documentoFijo}
                onChange={(ev) => setNumero(ev.target.value)}
              />
            </Field>
          </div>
          {documentoFijo && <FieldDescription>El documento ya está guardado; lo corrige quien lleva la contabilidad.</FieldDescription>}
          {!proveedor?.telefono && (
            <Field>
              <FieldLabel htmlFor="prov-telefono">Teléfono (opcional)</FieldLabel>
              <Input id="prov-telefono" value={telefono} maxLength={30} inputMode="tel" onChange={(ev) => setTelefono(ev.target.value)} />
              {!proveedor && <FieldDescription>Si ya existía alguien con ese nombre o documento, se usa el mismo.</FieldDescription>}
            </Field>
          )}

          <Pregunta
            texto="¿Es una persona o una empresa?"
            opciones={[
              ['natural', 'Persona'],
              ['juridica', 'Empresa'],
              ['nose', 'No sé'],
            ]}
            valor={persona}
            alCambiar={setPersona}
          />
          <Pregunta
            texto="¿Te da factura electrónica?"
            ayuda="La que llega al correo o trae un código QR. Un recibo a mano o un tiquete de caja no lo es."
            opciones={SI_NO}
            valor={factura}
            alCambiar={setFactura}
          />
          <Pregunta texto="¿Declara renta?" ayuda="Pregúntaselo; las empresas casi siempre declaran." opciones={SI_NO} valor={declara} alCambiar={setDeclara} />
          <Pregunta texto="¿Está en el régimen SIMPLE?" ayuda="Lo dice su factura o su RUT." opciones={SI_NO} valor={simple} alCambiar={setSimple} />
          <Pregunta texto="¿Cobra IVA?" ayuda="Es decir, si es responsable de IVA." opciones={SI_NO} valor={iva} alCambiar={setIva} />

          <Field data-invalid={Boolean(errorRut) || falta?.campo === 'rut'}>
            <FieldLabel>RUT (opcional)</FieldLabel>
            {proveedor?.rut_path && (
              <FieldDescription>Ya hay un RUT guardado{proveedor.rut_fecha ? `, del ${formatoFecha(proveedor.rut_fecha)}` : ''}. Si adjuntas otro, lo reemplaza.</FieldDescription>
            )}
            <CampoComprobante archivo={rut} alCambiar={setRut} alError={setErrorRut} etiqueta="Adjuntar foto o PDF del RUT" />
            {errorRut && <FieldError>{errorRut}</FieldError>}
          </Field>
          {rut && (
            <Field data-invalid={falta?.campo === 'rut'}>
              <FieldLabel htmlFor="prov-rut-fecha">Fecha que trae el RUT</FieldLabel>
              <Input
                id="prov-rut-fecha"
                type="date"
                max={hoyBogota()}
                value={rutFecha}
                onChange={(ev) => setRutFecha(ev.target.value)}
                aria-invalid={falta?.campo === 'rut'}
              />
              {falta?.campo === 'rut' ? (
                <FieldError>{falta.mensaje}</FieldError>
              ) : (
                <FieldDescription>En el RUT aparece como «Fecha generación documento PDF». Sirve para saber cuándo pedir uno nuevo.</FieldDescription>
              )}
            </Field>
          )}
          <PieFormulario
            pendiente={guardarProveedor.isPending}
            error={guardarProveedor.error}
            alCancelar={() => alCambiar(false)}
            textoGuardar={proveedor ? 'Guardar datos' : 'Guardar proveedor'}
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
