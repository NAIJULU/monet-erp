import { FlaskConical, Percent } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePerfil } from '@/lib/auth'
import { formatoFecha } from '@/lib/formato'
import { editaContabilidad } from '@/lib/permisos'
import { useAjustesContables, useColaPendiente } from '@/lib/queries/contabilidad'
import { useEquipos, useImpuestosPorProducto } from '@/lib/queries/impuestos'
import { Cierre } from './Cierre'
import { Comprobantes } from './Comprobantes'
import { Conciliacion } from './Conciliacion'
import { Configuracion } from './Configuracion'
import { Equipos, sinVidaUtil } from './Equipos'
import { EstadosFinancieros } from './EstadosFinancieros'
import { Libros } from './Libros'
import { PorContabilizar } from './PorContabilizar'
import { Seguimiento } from './Seguimiento'
import { Terceros } from './Terceros'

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
        <TabsList className="mb-4 w-full justify-start overflow-x-auto sm:w-auto print:hidden">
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
          <PorContabilizar edita={edita} />
        </TabsContent>
        <TabsContent value="seguimiento">
          <Seguimiento />
        </TabsContent>
        <TabsContent value="comprobantes">
          <Comprobantes edita={edita} />
        </TabsContent>
        <TabsContent value="libros">
          <Libros edita={edita} />
        </TabsContent>
        <TabsContent value="conciliacion">
          <Conciliacion edita={edita} />
        </TabsContent>
        <TabsContent value="estados">
          <EstadosFinancieros />
        </TabsContent>
        <TabsContent value="cierre">
          <Cierre edita={edita} />
        </TabsContent>
        <TabsContent value="terceros">
          <Terceros edita={edita} />
        </TabsContent>
        <TabsContent value="equipos">
          <Equipos edita={edita} />
        </TabsContent>
        <TabsContent value="configuracion">
          <Configuracion edita={edita} />
        </TabsContent>
      </Tabs>
    </>
  )
}
