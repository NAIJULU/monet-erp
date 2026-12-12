import type { ReactNode } from 'react'
import { MarcaGrande } from '@/components/Marca'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function DisenoAcceso({
  titulo,
  descripcion,
  children,
  pie,
}: {
  titulo: string
  descripcion?: ReactNode
  children: ReactNode
  pie?: ReactNode
}) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background px-4 py-10">
      {/* Detalle decorativo de hoja: solo en accesos, nunca detrás de datos. */}
      <svg
        aria-hidden="true"
        viewBox="0 0 200 200"
        className="pointer-events-none absolute -top-16 -left-20 size-72 text-hoja/10"
      >
        <path
          fill="currentColor"
          d="M20 180C40 80 110 20 190 10c-10 80-70 150-170 170Zm8-12C95 120 140 70 170 30 120 70 70 115 28 168Z"
        />
      </svg>
      <div className="relative flex w-full max-w-sm flex-col gap-8">
        <MarcaGrande />
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="font-heading text-xl leading-7">
              <h1>{titulo}</h1>
            </CardTitle>
            {descripcion && <CardDescription>{descripcion}</CardDescription>}
          </CardHeader>
          <CardContent>{children}</CardContent>
        </Card>
        {pie && <div className="text-center text-sm text-muted-foreground">{pie}</div>}
      </div>
    </main>
  )
}
