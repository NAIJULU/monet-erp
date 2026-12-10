import { lazy, type ComponentType } from 'react'
import { createBrowserRouter } from 'react-router'
import { AppShell } from '@/components/layout/AppShell'
import { Inicio } from '@/features/inicio/Inicio'
import { ErrorRuta } from './ErrorRuta'
import { Guardia, RequiereSesion, SoloSinSesion } from './guardias'
import { NoEncontrado } from './NoEncontrado'
import { Raiz } from './Raiz'

// Cada sección se descarga solo cuando se abre.
function perezoso<M extends Record<string, unknown>>(cargar: () => Promise<M>, nombre: keyof M) {
  return lazy(() => cargar().then((m) => ({ default: m[nombre] as ComponentType })))
}
const Ingresar = perezoso(() => import('@/features/auth/Ingresar'), 'Ingresar')
const Recuperar = perezoso(() => import('@/features/auth/Recuperar'), 'Recuperar')
const Restablecer = perezoso(() => import('@/features/auth/Restablecer'), 'Restablecer')
const MiCuenta = perezoso(() => import('@/features/cuenta/MiCuenta'), 'MiCuenta')
const Productos = perezoso(() => import('@/features/productos/Productos'), 'Productos')
const DetalleProducto = perezoso(() => import('@/features/productos/DetalleProducto'), 'DetalleProducto')
const Clientes = perezoso(() => import('@/features/clientes/Clientes'), 'Clientes')
const DetalleCliente = perezoso(() => import('@/features/clientes/DetalleCliente'), 'DetalleCliente')
const MisPrecios = perezoso(() => import('@/features/portal/MisPrecios'), 'MisPrecios')
const Pedidos = perezoso(() => import('@/features/pedidos/Pedidos'), 'Pedidos')
const NuevoPedido = perezoso(() => import('@/features/pedidos/NuevoPedido'), 'NuevoPedido')
const DetallePedido = perezoso(() => import('@/features/pedidos/DetallePedido'), 'DetallePedido')
const Inventario = perezoso(() => import('@/features/inventario/Inventario'), 'Inventario')
const Compras = perezoso(() => import('@/features/compras/Compras'), 'Compras')
const NuevaCompra = perezoso(() => import('@/features/compras/NuevaCompra'), 'NuevaCompra')
const DetalleCompra = perezoso(() => import('@/features/compras/DetalleCompra'), 'DetalleCompra')
const Finanzas = perezoso(() => import('@/features/finanzas/Finanzas'), 'Finanzas')
const Ferias = perezoso(() => import('@/features/ferias/Ferias'), 'Ferias')
const DetalleEvento = perezoso(() => import('@/features/ferias/DetalleEvento'), 'DetalleEvento')
const Informes = perezoso(() => import('@/features/informes/Informes'), 'Informes')
const Contabilidad = perezoso(() => import('@/features/contabilidad/Contabilidad'), 'Contabilidad')
const Ajustes = perezoso(() => import('@/features/ajustes/Ajustes'), 'Ajustes')
const PortalPedidos = perezoso(() => import('@/features/portal/PortalPedidos'), 'PortalPedidos')
const PortalNuevo = perezoso(() => import('@/features/portal/PortalNuevo'), 'PortalNuevo')
const PortalDetalle = perezoso(() => import('@/features/portal/PortalDetalle'), 'PortalDetalle')

export const router = createBrowserRouter([
  {
    element: <Raiz />,
    errorElement: <ErrorRuta />,
    children: [
      { path: 'ingresar', element: <SoloSinSesion><Ingresar /></SoloSinSesion> },
      { path: 'recuperar', element: <Recuperar /> },
      { path: 'restablecer', element: <Restablecer /> },
      {
        element: <RequiereSesion />,
        children: [
          {
            element: <AppShell />,
            children: [
              {
                // Si una pantalla falla, el aviso sale dentro de la app (con el menú).
                errorElement: <ErrorRuta dentroDeApp />,
                children: [
              { index: true, element: <Guardia seccion="inicio"><Inicio /></Guardia> },
              { path: 'pedidos', element: <Guardia seccion="pedidos"><Pedidos /></Guardia> },
              { path: 'pedidos/nuevo', element: <Guardia seccion="pedidos"><NuevoPedido /></Guardia> },
              { path: 'pedidos/:pedidoId', element: <Guardia seccion="pedidos"><DetallePedido /></Guardia> },
              { path: 'inventario', element: <Guardia seccion="inventario"><Inventario /></Guardia> },
              { path: 'compras', element: <Guardia seccion="compras"><Compras /></Guardia> },
              { path: 'compras/nueva', element: <Guardia seccion="compras"><NuevaCompra /></Guardia> },
              { path: 'compras/:compraId', element: <Guardia seccion="compras"><DetalleCompra /></Guardia> },
              { path: 'finanzas', element: <Guardia seccion="finanzas"><Finanzas /></Guardia> },
              { path: 'ferias', element: <Guardia seccion="ferias"><Ferias /></Guardia> },
              { path: 'ferias/:eventoId', element: <Guardia seccion="ferias"><DetalleEvento /></Guardia> },
              { path: 'productos', element: <Guardia seccion="productos"><Productos /></Guardia> },
              { path: 'productos/:presentacionId', element: <Guardia seccion="productos"><DetalleProducto /></Guardia> },
              { path: 'clientes', element: <Guardia seccion="clientes"><Clientes /></Guardia> },
              { path: 'clientes/:clienteId', element: <Guardia seccion="clientes"><DetalleCliente /></Guardia> },
              { path: 'informes', element: <Guardia seccion="informes"><Informes /></Guardia> },
              { path: 'contabilidad', element: <Guardia seccion="contabilidad"><Contabilidad /></Guardia> },
              { path: 'ajustes', element: <Guardia seccion="ajustes"><Ajustes /></Guardia> },
              { path: 'portal', element: <Guardia seccion="portal"><PortalPedidos /></Guardia> },
              { path: 'portal/nuevo', element: <Guardia seccion="portal-nuevo"><PortalNuevo /></Guardia> },
              { path: 'portal/pedidos/:pedidoId', element: <Guardia seccion="portal"><PortalDetalle /></Guardia> },
              { path: 'portal/precios', element: <Guardia seccion="portal-precios"><MisPrecios /></Guardia> },
              { path: 'cuenta', element: <MiCuenta /> },
              { path: '*', element: <NoEncontrado /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
])
