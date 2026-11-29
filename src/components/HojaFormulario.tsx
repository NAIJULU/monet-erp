import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { useEsEscritorio } from '@/hooks/use-media-query'

/** Formulario en hoja inferior (celular) o diálogo (tableta/escritorio). */
export function HojaFormulario({
  abierta,
  alCambiar,
  titulo,
  descripcion,
  children,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  titulo: string
  descripcion?: ReactNode
  children: ReactNode
}) {
  const escritorio = useEsEscritorio()

  if (escritorio) {
    return (
      <Dialog open={abierta} onOpenChange={alCambiar}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">{titulo}</DialogTitle>
            {descripcion ? <DialogDescription>{descripcion}</DialogDescription> : null}
          </DialogHeader>
          {children}
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Drawer open={abierta} onOpenChange={alCambiar} repositionInputs={false}>
      <DrawerContent className="max-h-[92dvh]">
        <DrawerHeader className="text-left">
          <DrawerTitle className="font-heading text-xl">{titulo}</DrawerTitle>
          {descripcion ? <DrawerDescription>{descripcion}</DrawerDescription> : null}
        </DrawerHeader>
        <div className="overflow-y-auto px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">{children}</div>
      </DrawerContent>
    </Drawer>
  )
}
