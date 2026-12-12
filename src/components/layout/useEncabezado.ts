import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from 'react'

/** A dónde lleva el chevron de volver del encabezado fijo, y con qué texto. */
export interface Volver {
  a: string
  texto: string
}

interface EstadoEncabezado {
  volver: Volver | null
  titulo: string | null
  /** El h1 de la página ya salió por arriba: el encabezado fijo muestra el título pequeño. */
  tituloFuera: boolean
}

export const INICIAL: EstadoEncabezado = { volver: null, titulo: null, tituloFuera: false }

// Dos contextos: las páginas solo escriben y no se vuelven a pintar cuando cambia el encabezado.
export const EstadoCtx = createContext<EstadoEncabezado>(INICIAL)
export const FijarCtx = createContext<Dispatch<SetStateAction<EstadoEncabezado>>>(() => {})

/** Altura del encabezado fijo; el h1 cuenta como fuera cuando pasa por debajo de él. */
const ALTO_ENCABEZADO = 64

export function useEstadoEncabezado() {
  return useContext(EstadoCtx)
}

/**
 * Pone el chevron de volver en el encabezado fijo, como la barra de navegación de iOS.
 * Llamarlo arriba del componente, antes de los estados de carga y error,
 * para que el camino de vuelta esté siempre.
 */
export function useVolver(a: string, texto: string) {
  const fijar = useContext(FijarCtx)
  useEffect(() => {
    fijar((e) => ({ ...e, volver: { a, texto } }))
    return () => fijar((e) => ({ ...e, volver: null }))
  }, [fijar, a, texto])
}

/**
 * Registra el título de la página y vigila su h1: cuando sale por arriba al hacer scroll,
 * el encabezado fijo muestra el título en tamaño normal (patrón «Large Title» de Apple).
 */
export function useTituloPagina(titulo: string) {
  const fijar = useContext(FijarCtx)
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    fijar((e) => ({ ...e, titulo, tituloFuera: false }))
    const el = ref.current
    let observador: IntersectionObserver | undefined
    if (el && typeof IntersectionObserver !== 'undefined') {
      observador = new IntersectionObserver(
        ([entrada]) => {
          const fuera = !entrada.isIntersecting && entrada.boundingClientRect.top < ALTO_ENCABEZADO
          fijar((e) => (e.tituloFuera === fuera ? e : { ...e, tituloFuera: fuera }))
        },
        { rootMargin: `-${ALTO_ENCABEZADO}px 0px 0px 0px` },
      )
      observador.observe(el)
    }
    return () => {
      observador?.disconnect()
      fijar((e) => ({ ...e, titulo: null, tituloFuera: false }))
    }
  }, [fijar, titulo])
  return ref
}
