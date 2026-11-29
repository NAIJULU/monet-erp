import { describe, expect, it } from 'vitest'
import { formatoCosto, formatoFecha, formatoPesos, hoyBogota, parsearPesos } from './formato'

const nbsp = (s: string) => s.replace(/ /g, ' ')

describe('formato de pesos colombianos', () => {
  it('precios sin decimales y con punto de miles', () => {
    expect(nbsp(formatoPesos(8000))).toBe('$ 8.000')
    expect(nbsp(formatoPesos('5500'))).toBe('$ 5.500')
    expect(nbsp(formatoPesos(2246.67))).toBe('$ 2.247')
  })
  it('costos muestran decimales solo cuando existen', () => {
    expect(nbsp(formatoCosto(166.67))).toBe('$ 166,67')
    expect(nbsp(formatoCosto(325))).toBe('$ 325')
  })
  it('valores vacíos se muestran como raya', () => {
    expect(formatoPesos(null)).toBe('—')
    expect(formatoCosto(undefined)).toBe('—')
  })
  it('lee montos escritos a mano', () => {
    expect(parsearPesos('8.000')).toBe(8000)
    expect(parsearPesos('$ 166,67')).toBe(166.67)
    expect(parsearPesos('')).toBeNull()
  })
})

describe('fechas en America/Bogota', () => {
  it('una fecha sin hora no se corre de día', () => {
    expect(formatoFecha('2026-12-10')).toMatch(/10/)
    expect(formatoFecha('2026-12-10')).toMatch(/dic/)
  })
  it('hoy se calcula con la hora de Bogotá, no la del servidor', () => {
    // 2026-12-01 03:00 UTC = 2026-11-30 22:00 en Bogotá
    expect(hoyBogota(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11-30')
    expect(hoyBogota(new Date('2026-12-01T06:00:00Z'))).toBe('2026-12-01')
  })
})
