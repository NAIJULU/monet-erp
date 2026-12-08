import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCrearProveedor } from '@/lib/queries/compras'
import { textoONulo } from '@/lib/texto'

const DOCUMENTOS = [
  ['NIT', 'NIT'],
  ['CC', 'Cédula'],
  ['CE', 'Cédula de extranjería'],
  ['PAS', 'Pasaporte'],
  ['OTRO', 'Otro'],
] as const

/** Crear un proveedor en plena compra: basta el nombre; lo demás se completa después. */
export function FormularioProveedor({
  abierta,
  alCambiar,
  nombreInicial,
  alCrear,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  nombreInicial: string
  alCrear: (id: number) => void
}) {
  const crear = useCrearProveedor()
  const [nombre, setNombre] = useState('')
  const [tipoDocumento, setTipoDocumento] = useState('NIT')
  const [numero, setNumero] = useState('')
  const [telefono, setTelefono] = useState('')
  const [falta, setFalta] = useState<string | null>(null)

  useEffect(() => {
    if (!abierta) return
    setNombre(nombreInicial)
    setTipoDocumento('NIT')
    setNumero('')
    setTelefono('')
    setFalta(null)
    crear.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, nombreInicial])

  const guardar = (ev: React.FormEvent) => {
    ev.preventDefault()
    ev.stopPropagation()
    if (nombre.trim().length < 2) return setFalta('Escribe el nombre.')
    setFalta(null)
    crear.mutate(
      {
        nombre: nombre.trim(),
        tipo_documento: textoONulo(numero) ? tipoDocumento : null,
        numero_documento: textoONulo(numero),
        telefono: textoONulo(telefono),
      },
      {
        onSuccess: (id) => {
          toast.success(`Proveedor guardado: ${nombre.trim()}.`)
          alCrear(id)
          alCambiar(false)
        },
      },
    )
  }

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Proveedor nuevo"
      descripcion="La persona o el negocio al que le compraste. Con el nombre basta para empezar."
    >
      <form onSubmit={guardar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(falta)}>
            <FieldLabel htmlFor="prov-nombre">Nombre</FieldLabel>
            <Input id="prov-nombre" value={nombre} maxLength={120} onChange={(ev) => setNombre(ev.target.value)} aria-invalid={Boolean(falta)} />
            {falta && <FieldError>{falta}</FieldError>}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="prov-tipo-doc">Documento (opcional)</FieldLabel>
              <Select value={tipoDocumento} onValueChange={setTipoDocumento}>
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
              <Input id="prov-numero" value={numero} maxLength={30} inputMode="numeric" onChange={(ev) => setNumero(ev.target.value)} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="prov-telefono">Teléfono (opcional)</FieldLabel>
            <Input id="prov-telefono" value={telefono} maxLength={30} inputMode="tel" onChange={(ev) => setTelefono(ev.target.value)} />
            <FieldDescription>Si ya existía alguien con ese nombre o documento, se usa el mismo.</FieldDescription>
          </Field>
          <PieFormulario pendiente={crear.isPending} error={crear.error} alCancelar={() => alCambiar(false)} textoGuardar="Guardar proveedor" />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
