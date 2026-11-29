import { cn } from '@/lib/utils'

/** Monograma circular de Monet (referencia de marca: círculo cacao con nombre en serif). */
export function Marca({ className, conNombre = true }: { className?: string; conNombre?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-cacao text-[0.95rem] font-heading text-background ring-2 ring-cacao/15 ring-offset-1 ring-offset-background"
      >
        M
      </span>
      {conNombre && (
        <span className="font-heading text-lg leading-none tracking-[0.2em] text-cacao uppercase">Monet</span>
      )}
    </span>
  )
}

/** Versión grande para el inicio de sesión. */
export function MarcaGrande() {
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="grid size-28 place-items-center rounded-full bg-cacao shadow-sm ring-4 ring-cacao/10">
        <span className="pl-[0.15em] font-heading text-lg tracking-[0.15em] text-background uppercase">Monet</span>
      </div>
      <p className="text-center text-sm text-muted-foreground">Heladería artesanal · Sabores del Llano</p>
    </div>
  )
}
