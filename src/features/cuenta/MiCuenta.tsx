import { toast } from 'sonner'
import { BotonCerrarSesion } from '@/components/BotonCerrarSesion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormularioContrasena } from '@/features/auth/FormularioContrasena'
import { useAuth, usePerfil } from '@/lib/auth'
import { NOMBRE_ROL, type Permiso } from '@/lib/permisos'

const PERMISOS: { clave: Permiso; etiqueta: string }[] = [
  { clave: 'produccion', etiqueta: 'Producción' },
  { clave: 'inventario', etiqueta: 'Inventario' },
  { clave: 'pedidos', etiqueta: 'Pedidos' },
  { clave: 'finanzas', etiqueta: 'Ingresos y gastos' },
  { clave: 'ferias', etiqueta: 'Ferias y eventos' },
]

export function MiCuenta() {
  const { data: perfil } = usePerfil()
  const { sesion } = useAuth()
  if (!perfil) return null

  return (
    <>
      <EncabezadoPagina titulo="Mi cuenta" />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{perfil.nombre || 'Sin nombre'}</CardTitle>
            <CardDescription>{sesion?.user.email}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Rol</dt>
                <dd className="font-medium">{NOMBRE_ROL[perfil.rol]}</dd>
              </div>
              {perfil.rol === 'operador' && (
                <div>
                  <dt className="mb-1.5 text-muted-foreground">Permisos</dt>
                  <dd className="flex flex-wrap gap-1.5">
                    {PERMISOS.filter((p) => perfil[`perm_${p.clave}`]).map((p) => (
                      <Badge key={p.clave} variant="success">
                        {p.etiqueta}
                      </Badge>
                    ))}
                    {PERMISOS.every((p) => !perfil[`perm_${p.clave}`]) && (
                      <span className="text-muted-foreground">Ninguno todavía</span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <BotonCerrarSesion variant="outline" className="w-full sm:w-auto" texto="Cerrar sesión en este dispositivo" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Cambiar contraseña</CardTitle>
            <CardDescription>Seguirás con la sesión abierta en este dispositivo.</CardDescription>
          </CardHeader>
          <CardContent>
            <FormularioContrasena
              textoBoton="Cambiar contraseña"
              alGuardar={() => toast.success('Contraseña actualizada.')}
            />
          </CardContent>
        </Card>
      </div>
    </>
  )
}
