import { describe, expect, it } from 'vitest'
import { enArchivo, marcaDe } from './marca-base'

describe('unit:gen-01 marca del negocio', () => {
  it('sin variables es Monet, como siempre', () => {
    expect(marcaDe({})).toEqual({
      nombre: 'Monet',
      lema: 'Heladería artesanal · Sabores del Llano',
      encabezado: 'Monet · Heladería artesanal',
      prefijoArchivo: 'monet',
    })
    expect(marcaDe({ VITE_NEGOCIO_NOMBRE: '  ' }).nombre).toBe('Monet')
  })

  it('otro negocio pone su nombre y su lema, y no hereda el de Monet', () => {
    expect(marcaDe({ VITE_NEGOCIO_NOMBRE: 'Panadería de ejemplo', VITE_NEGOCIO_LEMA: 'Pan de horno · Desde 1990' })).toEqual({
      nombre: 'Panadería de ejemplo',
      lema: 'Pan de horno · Desde 1990',
      encabezado: 'Panadería de ejemplo · Pan de horno',
      prefijoArchivo: 'panaderia-de-ejemplo',
    })
    const sinLema = marcaDe({ VITE_NEGOCIO_NOMBRE: 'Panadería de ejemplo' })
    expect(sinLema.lema).toBe('')
    expect(sinLema.encabezado).toBe('Panadería de ejemplo')
  })

  it('el nombre de archivo no lleva tildes ni signos', () => {
    expect(enArchivo('Café & Compañía Ñ')).toBe('cafe-compania-n')
    expect(marcaDe({ VITE_NEGOCIO_NOMBRE: '¡¿?!' }).prefijoArchivo).toBe('negocio')
  })
})
