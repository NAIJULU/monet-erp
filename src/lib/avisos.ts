import { toast } from 'sonner'

/**
 * Los avisos de éxito se van solos en 3,5 s. Los de error duran más y se
 * pueden cerrar, porque la persona tiene que alcanzar a leer qué falló.
 */
const errorOriginal = toast.error
toast.error = ((mensaje, opciones) => errorOriginal(mensaje, { duration: 7000, closeButton: true, ...opciones })) as typeof toast.error
