import { cn } from '@/lib/utils'
import { MARCA } from '@/lib/marca'

/** Monograma circular del negocio (referencia de marca: círculo cacao con nombre en serif). */
export function Marca({ className, conNombre = true }: { className?: string; conNombre?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-cacao text-[0.95rem] font-heading text-background ring-2 ring-cacao/15 ring-offset-1 ring-offset-background"
      >
        {MARCA.nombre.charAt(0)}
      </span>
      {conNombre && (
        <span className="truncate font-heading text-lg leading-none tracking-[0.2em] text-cacao uppercase">{MARCA.nombre}</span>
      )}
    </span>
  )
}

// Un nombre corto cabe en el círculo; uno largo va debajo, con la inicial en el círculo.
const CABE_EN_EL_CIRCULO = MARCA.nombre.length <= 8

/** Versión grande para el inicio de sesión. */
export function MarcaGrande() {
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="grid size-28 place-items-center rounded-full bg-cacao shadow-sm ring-4 ring-cacao/10">
        {CABE_EN_EL_CIRCULO ? (
          <span className="pl-[0.15em] font-heading text-lg tracking-[0.15em] text-background uppercase">{MARCA.nombre}</span>
        ) : (
          <span aria-hidden="true" className="font-heading text-4xl text-background">
            {MARCA.nombre.charAt(0)}
          </span>
        )}
      </div>
      {!CABE_EN_EL_CIRCULO && (
        <p className="text-center font-heading text-lg tracking-[0.15em] text-cacao uppercase">{MARCA.nombre}</p>
      )}
      {MARCA.lema && <p className="text-center text-sm text-muted-foreground">{MARCA.lema}</p>}
    </div>
  )
}
