import { describe, expect, it } from 'vitest'
import { enlaceWhatsApp, numeroWhatsApp } from './compartir'

describe('WhatsApp', () => {
  it('normaliza celulares colombianos', () => {
    expect(numeroWhatsApp('310 555 0000')).toBe('573105550000')
    expect(numeroWhatsApp('+57 310-555-0000')).toBe('573105550000')
    expect(numeroWhatsApp('6012345678')).toBeNull()
    expect(numeroWhatsApp(null)).toBeNull()
  })
  it('arma el enlace con el texto codificado', () => {
    expect(enlaceWhatsApp('Pedido #1', '3105550000')).toBe('https://wa.me/573105550000?text=Pedido%20%231')
    expect(enlaceWhatsApp('Hola')).toBe('https://wa.me/?text=Hola')
  })
})
