import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { hoyBogota } from '@/lib/formato'
import type { EventoLocal } from '@/lib/offline/db'
import { useActualizarEvento, useCrearEvento } from '@/lib/queries/ferias'
import { textoONulo } from '@/lib/texto'

export function FormularioEvento({ abierta, alCambiar, evento }: { abierta: boolean; alCambiar: (v: boolean) => void; evento?: EventoLocal }) {
  const crear = useCrearEvento()
  const actualizar = useActualizarEvento()
  const navigate = useNavigate()
  const mutacion = evento ? actualizar : crear
  const [nombre, setNombre] = useState('')
  const [lugar, setLugar] = useState('')
  const [inicio, setInicio] = useState(hoyBogota())
  const [fin, setFin] = useState('')
  const [nota, setNota] = useState('')
  const [errores, setErrores] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!abierta) return
    setNombre(evento?.nombre ?? '')
    setLugar(evento?.lugar ?? '')
    setInicio(evento?.fecha_inicio ?? hoyBogota())
    setFin(evento?.fecha_fin ?? '')
    setNota(evento?.nota ?? '')
    setErrores({})
    crear.reset()
    actualizar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const enviar = (ev: React.FormEvent) => {
    ev.preventDefault()
    const e: Record<string, string> = {}
    if (!nombre.trim()) e.nombre = 'Escribe el nombre del evento.'
    if (!inicio) e.inicio = 'Elige la fecha de inicio.'
    if (fin && fin < inicio) e.fin = 'Debe ser igual o posterior al inicio.'
    setErrores(e)
    if (Object.keys(e).length) return
    const datos = { nombre: nombre.trim(), lugar: textoONulo(lugar), fecha_inicio: inicio, fecha_fin: fin || null, nota: textoONulo(nota) }
    if (evento) {
      actualizar.mutate({ id: evento.id, ...datos }, { onSuccess: () => (toast.success('Evento guardado.'), alCambiar(false)) })
    } else {
      crear.mutate(datos, {
        onSuccess: (id) => {
          toast.success('Evento creado con el precio de feria vigente. Revisa la lista de precios.')
          alCambiar(false)
          navigate(`/ferias/${id}`)
        },
      })
    }
  }

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={evento ? 'Editar evento' : 'Nuevo evento'}>
      <form onSubmit={enviar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(errores.nombre)}>
            <FieldLabel htmlFor="ev-nombre">Nombre</FieldLabel>
            <Input id="ev-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Feria del Llano" />
            {errores.nombre && <FieldError>{errores.nombre}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="ev-lugar">Lugar</FieldLabel>
            <Input id="ev-lugar" value={lugar} onChange={(e) => setLugar(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={Boolean(errores.inicio)}>
              <FieldLabel htmlFor="ev-inicio">Desde</FieldLabel>
              <Input id="ev-inicio" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />
              {errores.inicio && <FieldError>{errores.inicio}</FieldError>}
            </Field>
            <Field data-invalid={Boolean(errores.fin)}>
              <FieldLabel htmlFor="ev-fin">Hasta (opcional)</FieldLabel>
              <Input id="ev-fin" type="date" value={fin} min={inicio} onChange={(e) => setFin(e.target.value)} />
              {errores.fin && <FieldError>{errores.fin}</FieldError>}
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="ev-nota">Nota (opcional)</FieldLabel>
            <Textarea id="ev-nota" rows={2} value={nota} onChange={(e) => setNota(e.target.value)} />
            {!evento && <FieldDescription>Se crea con el precio de feria vigente para cada producto activo.</FieldDescription>}
          </Field>
          <PieFormulario
            pendiente={mutacion.isPending}
            error={mutacion.error}
            alCancelar={() => alCambiar(false)}
            textoGuardar={evento ? 'Guardar' : 'Crear evento'}
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
