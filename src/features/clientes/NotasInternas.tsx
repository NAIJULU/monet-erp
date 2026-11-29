import { Loader2, LockKeyhole, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { ErrorCarga } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { mensajeError } from '@/lib/errores'
import { formatoFechaHora } from '@/lib/formato'
import { useEliminarNota, useGuardarNota, useNotasInternas } from '@/lib/queries/clientes'
import type { NotaInterna } from '@/lib/tipos'

/** Notas que solo ve la administración. Nunca se muestran al cliente. */
export function NotasInternas({
  entidad,
  entidadId,
  descripcion = 'Solo las ve la administración. Nunca aparecen en el portal ni en documentos del cliente.',
}: {
  entidad: NotaInterna['entidad']
  entidadId: number
  descripcion?: string
}) {
  const notas = useNotasInternas(entidad, entidadId)
  const guardar = useGuardarNota()
  const eliminar = useEliminarNota()
  const [texto, setTexto] = useState('')
  const [editando, setEditando] = useState<NotaInterna | null>(null)
  const [borrando, setBorrando] = useState<NotaInterna | null>(null)

  const enviar = () => {
    if (!texto.trim()) return
    guardar.mutate(
      { id: editando?.id, entidad, entidad_id: entidadId, texto: texto.trim() },
      {
        onSuccess: () => {
          toast.success(editando ? 'Nota actualizada.' : 'Nota guardada.')
          setTexto('')
          setEditando(null)
        },
      },
    )
  }

  return (
    <Card className="border-cacao/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <LockKeyhole className="size-4 text-cacao" aria-hidden="true" />
          Notas internas
        </CardTitle>
        <CardDescription>{descripcion}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {notas.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : notas.isError ? (
          <ErrorCarga error={notas.error} alReintentar={() => notas.refetch()} />
        ) : notas.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin notas todavía.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {notas.data.map((n) => (
              <li key={n.id} className="rounded-xl bg-secondary/60 p-3 text-sm">
                <p className="whitespace-pre-wrap">{n.texto}</p>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{formatoFechaHora(n.actualizado_en)}</span>
                  <span className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Editar nota"
                      onClick={() => {
                        setEditando(n)
                        setTexto(n.texto)
                      }}
                    >
                      <Pencil />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label="Borrar nota" onClick={() => setBorrando(n)}>
                      <Trash2 />
                    </Button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <label htmlFor={`nota-${entidad}-${entidadId}`} className="sr-only">
          {editando ? 'Editar nota interna' : 'Nueva nota interna'}
        </label>
        <Textarea
          id={`nota-${entidad}-${entidadId}`}
          rows={2}
          placeholder="Escribe una nota interna…"
          value={texto}
          onChange={(ev) => setTexto(ev.target.value)}
        />
        {guardar.isError && (
          <Alert variant="destructive">
            <AlertDescription>No se guardó. {mensajeError(guardar.error)}</AlertDescription>
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          {editando && (
            <Button
              variant="outline"
              onClick={() => {
                setEditando(null)
                setTexto('')
              }}
            >
              Cancelar
            </Button>
          )}
          <Button onClick={enviar} disabled={!texto.trim() || guardar.isPending}>
            {guardar.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />}
            {guardar.isPending ? 'Guardando…' : editando ? 'Guardar cambios' : 'Agregar nota'}
          </Button>
        </div>
      </CardContent>
      <ConfirmarAccion
        abierta={borrando !== null}
        alCambiar={(v) => {
          if (!v) {
            setBorrando(null)
            eliminar.reset()
          }
        }}
        titulo="¿Borrar esta nota?"
        descripcion={<p className="line-clamp-3">{borrando?.texto}</p>}
        textoConfirmar="Borrar"
        peligrosa
        pendiente={eliminar.isPending}
        error={eliminar.isError ? mensajeError(eliminar.error) : null}
        alConfirmar={() =>
          borrando &&
          eliminar.mutate(borrando.id, {
            onSuccess: () => {
              toast.success('Nota borrada.')
              setBorrando(null)
            },
          })
        }
      />
    </Card>
  )
}
