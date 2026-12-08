import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Pastillas } from '@/features/contabilidad/Pastillas'
import { useCrearInsumoCompra } from '@/lib/queries/compras'
import type { Unidad } from '@/lib/tipos'

type Tipo = 'ingrediente' | 'empaque' | 'otro'

/** Crear un ingrediente o empaque en plena compra, con lo mínimo para llevarlo en inventario. */
export function FormularioInsumoRapido({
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
  const crear = useCrearInsumoCompra()
  const [nombre, setNombre] = useState('')
  const [tipo, setTipo] = useState<Tipo>('ingrediente')
  const [unidad, setUnidad] = useState<Unidad>('g')
  const [falta, setFalta] = useState<string | null>(null)

  useEffect(() => {
    if (!abierta) return
    setNombre(nombreInicial)
    setTipo('ingrediente')
    setUnidad('g')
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
      { nombre: nombre.trim(), tipo, unidad_base: unidad },
      {
        onSuccess: (id) => {
          toast.success(`Guardado: ${nombre.trim()}.`)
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
      titulo="Ingrediente o empaque nuevo"
      descripcion="Queda en el inventario desde esta compra. El costo para las recetas lo confirma después la administración."
    >
      <form onSubmit={guardar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(falta)}>
            <FieldLabel htmlFor="ins-nombre">Nombre</FieldLabel>
            <Input id="ins-nombre" value={nombre} maxLength={80} onChange={(ev) => setNombre(ev.target.value)} aria-invalid={Boolean(falta)} />
            {falta && <FieldError>{falta}</FieldError>}
          </Field>
          <Field>
            <FieldLabel>¿Qué es?</FieldLabel>
            <Pastillas
              etiqueta="Qué es"
              opciones={[
                ['ingrediente', 'Ingrediente'],
                ['empaque', 'Empaque'],
                ['otro', 'Otro'],
              ]}
              valor={tipo}
              alCambiar={(t) => {
                setTipo(t)
                if (t === 'empaque') setUnidad('und')
              }}
            />
          </Field>
          <Field>
            <FieldLabel>¿Cómo se mide?</FieldLabel>
            <Pastillas
              etiqueta="Cómo se mide"
              opciones={[
                ['g', 'Por peso'],
                ['ml', 'Por volumen'],
                ['und', 'Por unidades'],
              ]}
              valor={unidad}
              alCambiar={setUnidad}
            />
            <FieldDescription>
              {unidad === 'g'
                ? 'Se lleva en gramos; al comprar puedes escribir kilos.'
                : unidad === 'ml'
                  ? 'Se lleva en mililitros; al comprar puedes escribir litros.'
                  : 'Se cuenta por unidades.'}
            </FieldDescription>
          </Field>
          <PieFormulario pendiente={crear.isPending} error={crear.error} alCancelar={() => alCambiar(false)} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
