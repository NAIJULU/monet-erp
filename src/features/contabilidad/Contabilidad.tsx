import { FlaskConical, Percent } from 'lucide-react'
import { lazy, Suspense, type ComponentType } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePerfil } from '@/lib/auth'
import { formatoFecha } from '@/lib/formato'
import { editaContabilidad } from '@/lib/permisos'
import { useAjustesContables, useColaPendiente } from '@/lib/queries/contabilidad'
import { useEquipos, useImpuestosPorProducto } from '@/lib/queries/impuestos'
import { Equipos, sinVidaUtil } from './Equipos'
import { PorContabilizar } from './PorContabilizar'

// Cada pestaña se descarga cuando se abre (la de pendientes y la de equipos van con la página).
function pestana<P extends object>(cargar: () => Promise<Record<string, unknown>>, nombre: string) {
  return lazy(() => cargar().then((m) => ({ default: m[nombre] as ComponentType<P> })))
}
type ConEdita = { edita: boolean }
const Cierre = pestana<ConEdita>(() => import('./Cierre'), 'Cierre')
const Comprobantes = pestana<ConEdita>(() => import('./Comprobantes'), 'Comprobantes')
const Conciliacion = pestana<ConEdita>(() => import('./Conciliacion'), 'Conciliacion')
const Configuracion = pestana<ConEdita>(() => import('./Configuracion'), 'Configuracion')
const EstadosFinancieros = pestana<object>(() => import('./EstadosFinancieros'), 'EstadosFinancieros')
const Libros = pestana<ConEdita>(() => import('./Libros'), 'Libros')
const Seguimiento = pestana<object>(() => import('./Seguimiento'), 'Seguimiento')
const Terceros = pestana<ConEdita>(() => import('./Terceros'), 'Terceros')

const VISTAS = ['pendientes', 'seguimiento', 'comprobantes', 'libros', 'conciliacion', 'estados', 'cierre', 'terceros', 'equipos', 'configuracion'] as const

export function Contabilidad() {
  const { data: perfil } = usePerfil()
  const edita = editaContabilidad(perfil)
  const ajustes = useAjustesContables()
  const cola = useColaPendiente()
  const [params, setParams] = useSearchParams()
  const vista = (VISTAS as readonly string[]).includes(params.get('vista') ?? '') ? params.get('vista')! : 'pendientes'
  const pendientes = cola.data?.length ?? 0
  const sinImpuesto = useImpuestosPorProducto().data?.pendientes ?? 0
  const equiposPorDefinir = useEquipos().data?.filter(sinVidaUtil).length ?? 0
  const definiendo = vista === 'configuracion' && params.get('apartado') === 'impuestos' && params.get('de') === 'ventas'

  return (
    <>
      {/* Al imprimir un estado financiero o una conciliación solo sale el informe. */}
      <div className="print:hidden">
        <EncabezadoPagina
          titulo="Contabilidad"
          ayuda="contabilidad"
          descripcion={
            edita
              ? 'Sale sola de lo que se registra en pedidos, ferias y finanzas. Aquí se revisa y se configura.'
              : 'Consulta y exporta los libros. Tu cuenta es de solo lectura.'
          }
        />
        {ajustes.data?.estado === 'practica' && (
          <Alert className="mb-4">
            <FlaskConical />
            <AlertTitle>Contabilidad en práctica</AlertTitle>
            <AlertDescription>
              Los comprobantes desde el {formatoFecha(ajustes.data.fecha_inicio_contable)} son de ensayo: sirven para revisar
              que todo quede bien antes de empezar. Cuando la empresa esté constituida, la administración inicia la
              contabilidad oficial en Configuración.
            </AlertDescription>
          </Alert>
        )}
        {sinImpuesto > 0 && !definiendo && (
          <Alert className="mb-4">
            <Percent />
            <AlertTitle>
              {sinImpuesto === 1 ? 'Hay un producto sin definir sus impuestos' : `Hay ${sinImpuesto} productos sin definir sus impuestos`}
            </AlertTitle>
            <AlertDescription>
              Mientras tanto sus ventas se contabilizan sin impuesto.{' '}
              {edita ? (
                <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=configuracion&apartado=impuestos&de=ventas">
                  Definir
                </Link>
              ) : (
                'Lo define la administración o quien lleva la contabilidad, en Configuración.'
              )}
            </AlertDescription>
          </Alert>
        )}
      </div>
      <Tabs value={vista} onValueChange={(v) => setParams(v === 'pendientes' ? {} : { vista: v }, { replace: true })}>
        <TabsList className="mb-4 w-full justify-start overflow-x-auto scrollbar-none sm:w-auto print:hidden">
          <TabsTrigger value="pendientes">
            Por contabilizar
            {pendientes > 0 && <Badge variant="warning">{pendientes}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="seguimiento">Seguimiento</TabsTrigger>
          <TabsTrigger value="comprobantes">Comprobantes</TabsTrigger>
          <TabsTrigger value="libros">Libros</TabsTrigger>
          <TabsTrigger value="conciliacion">Conciliación</TabsTrigger>
          <TabsTrigger value="estados">Estados</TabsTrigger>
          <TabsTrigger value="cierre">Cierre</TabsTrigger>
          <TabsTrigger value="terceros">Terceros</TabsTrigger>
          <TabsTrigger value="equipos">
            Equipos
            {equiposPorDefinir > 0 && <Badge variant="warning">{equiposPorDefinir}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="configuracion">Configuración</TabsTrigger>
        </TabsList>
        <TabsContent value="pendientes">
          <Suspense fallback={<ListaCargando />}><PorContabilizar edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="seguimiento">
          <Suspense fallback={<ListaCargando />}><Seguimiento /></Suspense>
        </TabsContent>
        <TabsContent value="comprobantes">
          <Suspense fallback={<ListaCargando />}><Comprobantes edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="libros">
          <Suspense fallback={<ListaCargando />}><Libros edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="conciliacion">
          <Suspense fallback={<ListaCargando />}><Conciliacion edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="estados">
          <Suspense fallback={<ListaCargando />}><EstadosFinancieros /></Suspense>
        </TabsContent>
        <TabsContent value="cierre">
          <Suspense fallback={<ListaCargando />}><Cierre edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="terceros">
          <Suspense fallback={<ListaCargando />}><Terceros edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="equipos">
          <Suspense fallback={<ListaCargando />}><Equipos edita={edita} /></Suspense>
        </TabsContent>
        <TabsContent value="configuracion">
          <Suspense fallback={<ListaCargando />}><Configuracion edita={edita} /></Suspense>
        </TabsContent>
      </Tabs>
    </>
  )
}
