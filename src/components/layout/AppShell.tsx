import { Ellipsis } from 'lucide-react'
import { Suspense, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { dividirNavegacion, ITEM_CUENTA, navegacionPara, type ItemNavegacion } from '@/app/navegacion'
import { ListaCargando } from '@/components/EstadosCarga'
import { BotonCerrarSesion } from '@/components/BotonCerrarSesion'
import { IndicadorSync } from '@/components/IndicadorSync'
import { Marca } from '@/components/Marca'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_ROL } from '@/lib/permisos'
import { cn } from '@/lib/utils'

function esActiva(ruta: string, pathname: string) {
  if (ruta === '/' || ruta === '/portal') return pathname === ruta
  return pathname === ruta || pathname.startsWith(`${ruta}/`)
}

export function AppShell() {
  const { data: perfil } = usePerfil()
  const { pathname } = useLocation()
  const [masAbierto, setMasAbierto] = useState(false)

  const items = navegacionPara(perfil)
  const { principales, mas } = dividirNavegacion(items)
  const enMas = [...mas, ITEM_CUENTA]
  const masActivo = enMas.some((i) => esActiva(i.ruta, pathname))
  // En un flujo de creación la barra inferior se oculta, como una hoja modal en iOS:
  // la única barra fija es la del formulario, con su total y su botón.
  const enFlujoCreacion = pathname === '/pedidos/nuevo' || pathname === '/compras/nueva'

  return (
    <div className="min-h-dvh bg-background md:grid md:grid-cols-[16rem_1fr] print:block print:bg-white">
      {/* Barra lateral: tableta y escritorio */}
      <aside className="sticky top-0 hidden h-dvh print:hidden flex-col border-r border-sidebar-border bg-sidebar md:flex">
        <div className="px-5 pt-6 pb-4">
          <Marca />
        </div>
        <nav aria-label="Secciones" className="flex flex-1 flex-col gap-1 overflow-y-auto px-3">
          {items.map((item) => (
            <EnlaceLateral key={item.ruta} item={item} activo={esActiva(item.ruta, pathname)} />
          ))}
        </nav>
        <div className="border-t border-sidebar-border p-3">
          <EnlaceLateral item={ITEM_CUENTA} activo={esActiva(ITEM_CUENTA.ruta, pathname)} />
          <div className="px-3 pt-2 text-xs text-muted-foreground">
            <p className="truncate font-medium text-foreground">{perfil?.nombre || perfil?.correo}</p>
            {perfil && <p>{NOMBRE_ROL[perfil.rol]}</p>}
          </div>
          <BotonCerrarSesion variant="ghost" className="mt-2 w-full justify-start" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 print:hidden items-center justify-between gap-3 border-b border-border/70 bg-background/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur md:h-16 md:px-8">
          <span className="md:hidden">
            <Marca />
          </span>
          <span className="hidden md:block" />
          <IndicadorSync />
        </header>

        <main className={cn('mx-auto w-full max-w-5xl flex-1 px-4 pt-5 md:px-8 md:pt-8 md:pb-10 print:max-w-none print:p-0', enFlujoCreacion ? 'pb-8' : 'pb-28')}>
          <Suspense fallback={<ListaCargando />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Barra inferior: celular */}
      <nav
        aria-label="Secciones"
        className={cn('fixed inset-x-0 bottom-0 z-40 border-t print:hidden border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden', enFlujoCreacion && 'hidden')}
      >
        <ul
          className="mx-auto grid max-w-md"
          style={{ gridTemplateColumns: `repeat(${principales.length + 1}, minmax(0, 1fr))` }}
        >
          {principales.map((item) => (
            <li key={item.ruta}>
              <NavLink
                to={item.ruta}
                end={item.ruta === '/' || item.ruta === '/portal'}
                className={cn(
                  'flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-xs font-medium text-muted-foreground',
                  esActiva(item.ruta, pathname) && 'text-primary',
                )}
              >
                <item.icono className="size-6" aria-hidden="true" />
                <span className="max-w-full truncate">{item.corta}</span>
              </NavLink>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMasAbierto(true)}
              className={cn(
                'flex min-h-16 w-full flex-col items-center justify-center gap-1 px-1 text-xs font-medium text-muted-foreground',
                masActivo && 'text-primary',
              )}
            >
              <Ellipsis className="size-6" aria-hidden="true" />
              Más
            </button>
          </li>
        </ul>
      </nav>

      <Drawer open={masAbierto} onOpenChange={setMasAbierto}>
        <DrawerContent>
          <DrawerHeader className="text-left">
            <DrawerTitle>Más opciones</DrawerTitle>
            <DrawerDescription>
              {perfil?.nombre || perfil?.correo}
              {perfil && ` · ${NOMBRE_ROL[perfil.rol]}`}
            </DrawerDescription>
          </DrawerHeader>
          <nav aria-label="Más secciones" className="flex flex-col gap-1 px-4 pb-2">
            {enMas.map((item) => (
              <NavLink
                key={item.ruta}
                to={item.ruta}
                onClick={() => setMasAbierto(false)}
                className={cn(
                  'flex min-h-12 items-center gap-3 rounded-xl px-3 text-base font-medium hover:bg-muted',
                  esActiva(item.ruta, pathname) && 'bg-secondary text-primary',
                )}
              >
                <item.icono className="size-5" aria-hidden="true" />
                {item.etiqueta}
              </NavLink>
            ))}
          </nav>
          <div className="px-4 pt-2 pb-6">
            <BotonCerrarSesion variant="outline" className="w-full" />
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  )
}

function EnlaceLateral({ item, activo }: { item: ItemNavegacion; activo: boolean }) {
  return (
    <NavLink
      to={item.ruta}
      end={item.ruta === '/' || item.ruta === '/portal'}
      className={cn(
        'flex min-h-11 items-center gap-3 rounded-xl px-3 text-[0.95rem] font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent',
        activo && 'bg-sidebar-accent text-primary',
      )}
    >
      <item.icono className="size-5" aria-hidden="true" />
      {item.etiqueta}
    </NavLink>
  )
}
