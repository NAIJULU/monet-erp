/** Número de WhatsApp en formato internacional para Colombia, o null si no parece un celular. */
export function numeroWhatsApp(telefono: string | null | undefined): string | null {
  const d = (telefono ?? '').replace(/\D/g, '')
  if (d.length === 10 && d.startsWith('3')) return `57${d}`
  if (d.length === 12 && d.startsWith('573')) return d
  return null
}

export function enlaceWhatsApp(texto: string, telefono?: string | null): string {
  const numero = numeroWhatsApp(telefono)
  return `https://wa.me/${numero ?? ''}?text=${encodeURIComponent(texto)}`
}
