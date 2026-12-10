/**
 * Nombre y lema del negocio que muestra la app (docs/NUEVO-NEGOCIO.md).
 * Hay un despliegue por negocio y la marca se ve antes de entrar y sin conexión,
 * así que sale de variables de la compilación y no de la base:
 * VITE_NEGOCIO_NOMBRE y VITE_NEGOCIO_LEMA. Sin ellas, es Monet.
 * La razón social de los documentos contables sí sale de Ajustes.
 */
import { marcaDe } from './marca-base'

export type { Marca } from './marca-base'
export { enArchivo, marcaDe } from './marca-base'

export const MARCA = marcaDe(import.meta.env)
