/** Cómo se arma la marca del negocio a partir de las variables. La usa también vite.config.ts. */
export interface Marca {
  nombre: string
  lema: string
  /** Primera línea de un documento: «Monet · Heladería artesanal». */
  encabezado: string
  /** Prefijo de los archivos que se descargan: «monet». */
  prefijoArchivo: string
}

const NOMBRE = 'Monet'
const LEMA = 'Heladería artesanal · Sabores del Llano'

/** Texto apto para un nombre de archivo: minúsculas, sin tildes, con guiones. */
export function enArchivo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function marcaDe(env: { VITE_NEGOCIO_NOMBRE?: string; VITE_NEGOCIO_LEMA?: string } = {}): Marca {
  const nombre = env.VITE_NEGOCIO_NOMBRE?.trim() || NOMBRE
  // Un negocio con otro nombre no hereda el lema de Monet.
  const lema = env.VITE_NEGOCIO_LEMA !== undefined ? env.VITE_NEGOCIO_LEMA.trim() : nombre === NOMBRE ? LEMA : ''
  const primera = lema.split(' · ')[0]
  return {
    nombre,
    lema,
    encabezado: primera ? `${nombre} · ${primera}` : nombre,
    prefijoArchivo: enArchivo(nombre) || 'negocio',
  }
}
