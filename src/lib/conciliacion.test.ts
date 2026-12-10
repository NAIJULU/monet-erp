import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  candidatos,
  csvConciliacion,
  motivosPara,
  resumenConciliacion,
  type Conciliacion,
  type MovimientoLibros,
  type ResumenConciliacion,
} from './conciliacion'
import {
  ErrorExtracto,
  adivinarFormato,
  aplicarFormato,
  descuadreExtracto,
  faltaEnFormato,
  formatoSirve,
  leerArchivoExtracto,
  leerFecha,
  leerNumero,
  partirCSV,
  periodoSugerido,
  type FormatoExtracto,
} from './extracto'

// Extractos inventados: ningún banco entrega exactamente estos archivos.
const bytes = (t: string) => strToU8(t)
const latin1 = (t: string) => Uint8Array.from([...t].map((c) => c.charCodeAt(0)))
const leer = (t: string) => {
  const tabla = leerArchivoExtracto(bytes(t))
  const formato = adivinarFormato(tabla)
  return { tabla, formato, leido: aplicarFormato(tabla, formato) }
}

const CSV = [
  'Fecha;Descripción;Referencia;Valor;Saldo',
  '03/02/2027;"ABONO; TRANSFERENCIA";A-1;500.000,00;1.500.000,00',
  '05/02/2027;Pago internet;;-80.000,00;1.420.000,00',
  '09/02/2027;"Cuota ""de manejo""";;-6.000,50;1.413.999,50',
].join('\r\n')

/** Un .xlsx mínimo: dos renglones de títulos sueltos, encabezado y tres movimientos. */
function xlsx({ fechas1904 = false }: { fechas1904?: boolean } = {}): Uint8Array {
  const cadenas = ['Banco de prueba', 'Fecha', 'Detalle', 'Débitos', 'Créditos', 'Saldo', 'Abono venta', 'Pago <internet> & más', 'Intereses']
  const sst = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cadenas
    .map((c, i) => (i === 6 ? `<si><r><t>Abono </t></r><r><t>venta</t></r></si>` : `<si><t xml:space="preserve">${c.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></si>`))
    .join('')}</sst>`
  // Estilo 1: fecha de fábrica (14). Estilo 2: fecha con formato propio. Estilo 3: número con miles.
  const estilos = `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
    <numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/><numFmt numFmtId="165" formatCode="#,##0.00 &quot;COP&quot;"/></numFmts>
    <cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`
  // 46421 es el 3 de febrero de 2027 en el calendario de 1900.
  const serie = (n: number) => (fechas1904 ? n - 1462 : n)
  const hoja = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c></row>
    <row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c><c r="D3" t="s"><v>4</v></c><c r="E3" t="s"><v>5</v></c></row>
    <row r="4"><c r="A4" s="1"><v>${serie(46421)}</v></c><c r="B4" t="s"><v>6</v></c><c r="D4" s="3"><v>500000</v></c><c r="E4" s="3"><v>1500000</v></c></row>
    <row r="5"><c r="A5" s="2"><v>${serie(46423)}</v></c><c r="B5" t="s"><v>7</v></c><c r="C5" s="3"><v>80000.5</v></c><c r="E5" s="3"><v>1419999.5</v></c></row>
    <row r="6"><c r="A6" s="1"><v>${serie(46446)}</v></c><c r="B6" t="inlineStr"><is><t>Intereses</t></is></c><c r="D6"><v>1200</v></c><c r="E6"><v>1421199.5</v></c></row>
  </sheetData></worksheet>`
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${fechas1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="Movimientos" sheetId="1" r:id="rId7"/><sheet name="Otra" sheetId="2" r:id="rId8"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId8" Target="worksheets/sheet1.xml"/><Relationship Id="rId7" Target="worksheets/sheet2.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1"><v>999</v></c></row></sheetData></worksheet>'),
    'xl/worksheets/sheet2.xml': strToU8(hoja),
    'xl/sharedStrings.xml': strToU8(sst),
    'xl/styles.xml': strToU8(estilos),
  })
}

describe('unit:con-01 leer el archivo del banco', () => {
  it('lee un CSV con comillas, punto y coma dentro del texto y comillas dobladas', () => {
    const { tabla, formato, leido } = leer(CSV)
    expect(tabla).toHaveLength(4)
    expect(formato).toMatchObject({ encabezado: 0, fecha: 0, descripcion: 1, referencia: 2, valor: 3, saldo: 4, entra: null, sale: null, orden_fecha: 'dma', decimal: ',' })
    expect(leido.lineas).toEqual([
      { fecha: '2027-02-03', descripcion: 'ABONO; TRANSFERENCIA', referencia: 'A-1', valor: 500000 },
      { fecha: '2027-02-05', descripcion: 'Pago internet', referencia: null, valor: -80000 },
      { fecha: '2027-02-09', descripcion: 'Cuota "de manejo"', referencia: null, valor: -6000.5 },
    ])
    expect(leido).toMatchObject({ errores: [], ignorados: 0, desde: '2027-02-03', hasta: '2027-02-09', saldo_inicial: 1000000, saldo_final: 1413999.5 })
  })

  it('reconoce el separador: coma, tabulador o barra', () => {
    const coma = leer('Date,Description,Amount\n2027-02-03,"Abono, venta","1,234.50"\n2027-02-05,Pago,-80.25\n')
    expect(coma.formato).toMatchObject({ fecha: 0, descripcion: 1, valor: 2, decimal: '.' })
    expect(coma.leido.lineas).toEqual([
      { fecha: '2027-02-03', descripcion: 'Abono, venta', referencia: null, valor: 1234.5 },
      { fecha: '2027-02-05', descripcion: 'Pago', referencia: null, valor: -80.25 },
    ])
    const tab = leer('Fecha\tConcepto\tValor\n03/02/2027\tAbono\t1.000\n')
    expect(tab.leido.lineas).toEqual([{ fecha: '2027-02-03', descripcion: 'Abono', referencia: null, valor: 1000 }])
    const barra = leer('Fecha|Detalle|Monto\n03-02-2027|Abono|1000\n04-02-2027|Pago|-20\n')
    expect(barra.leido.lineas.map((l) => l.valor)).toEqual([1000, -20])
  })

  it('un salto de renglón dentro de comillas no parte el movimiento', () => {
    expect(partirCSV('a;"uno\ndos";3\nb;c;4', ';')).toEqual([['a', 'uno\ndos', '3'], ['b', 'c', '4']])
  })

  it('lee Windows-1252 (el CSV de Excel en español) y UTF-8 con BOM', () => {
    const texto = 'Fecha;Descripción;Valor\n03/02/2027;Consignación señor Muñoz;1.000\n'
    expect(aplicarFormato(leerArchivoExtracto(latin1(texto)), adivinarFormato(leerArchivoExtracto(latin1(texto)))).lineas[0].descripcion).toBe('Consignación señor Muñoz')
    const conBom = leerArchivoExtracto(bytes('﻿' + texto))
    expect(conBom[0][0]).toBe('Fecha')
    expect(adivinarFormato(conBom).descripcion).toBe(1)
  })

  it('salta los renglones de arriba y los totales de abajo', () => {
    const { formato, leido } = leer(
      [
        'BANCO DE PRUEBA;;;',
        'Cuenta de ahorros 000-111;;;',
        'Fecha;Descripción;Débitos;Créditos',
        '03/02/2027;Abono;;500.000',
        '05/02/2027;Pago;80.000;',
        '06/02/2027;Consulta de saldo;0;0',
        'Totales;;80.000;500.000',
        ';;;',
      ].join('\n'),
    )
    expect(formato).toMatchObject({ encabezado: 2, fecha: 0, descripcion: 1, sale: 2, entra: 3, valor: null })
    expect(leido.lineas.map((l) => l.valor)).toEqual([500000, -80000])
    // El movimiento en cero y el renglón de totales.
    expect(leido.ignorados).toBe(2)
    expect(leido.errores).toEqual([])
  })

  it('dos columnas: débitos y créditos, aunque el débito venga con signo', () => {
    const { leido } = leer('Fecha;Detalle;Débito;Crédito\n03/02/2027;Pago;-80.000,00;\n04/02/2027;Abono;;90.000,00\n')
    expect(leido.lineas.map((l) => l.valor)).toEqual([-80000, 90000])
  })

  it('deja en orden de fecha un archivo que trae lo más reciente primero', () => {
    const { leido } = leer('Fecha;Descripción;Valor;Saldo\n09/02/2027;C;-10;1.090\n05/02/2027;B;100;1.100\n03/02/2027;A;-500;1.000\n')
    expect(leido.lineas.map((l) => l.descripcion)).toEqual(['A', 'B', 'C'])
    expect(leido).toMatchObject({ saldo_inicial: 1500, saldo_final: 1090, desde: '2027-02-03', hasta: '2027-02-09' })
  })

  it('no propone saldos si la columna de saldo no cuadra con los movimientos', () => {
    const { leido } = leer('Fecha;Descripción;Valor;Saldo\n03/02/2027;A;-500;1.000\n05/02/2027;B;100;9.999\n')
    expect(leido).toMatchObject({ saldo_inicial: null, saldo_final: null })
  })

  it('avisa del renglón que no entiende en vez de saltarlo', () => {
    const { leido } = leer('Fecha;Descripción;Valor\n03/02/2027;A;-500\n31/02/2027;B;100\n05/02/2027;C;mil pesos\n')
    expect(leido.lineas).toHaveLength(1)
    expect(leido.errores).toEqual(['Renglón 3: no entiendo la fecha «31/02/2027».', 'Renglón 4: no entiendo el valor «mil pesos».'])
  })

  it('lee un Excel .xlsx: primera hoja, textos, fechas y números de verdad', () => {
    const tabla = leerArchivoExtracto(xlsx())
    expect(tabla[0]).toEqual(['Banco de prueba'])
    expect(tabla[1]).toEqual(['Fecha', 'Detalle', 'Débitos', 'Créditos', 'Saldo'])
    expect(tabla[2]).toEqual(['2027-02-03', 'Abono venta', '', 500000, 1500000])
    const formato = adivinarFormato(tabla)
    expect(formato).toMatchObject({ encabezado: 1, fecha: 0, descripcion: 1, sale: 2, entra: 3, saldo: 4, valor: null })
    const leido = aplicarFormato(tabla, formato)
    expect(leido.lineas).toEqual([
      { fecha: '2027-02-03', descripcion: 'Abono venta', referencia: null, valor: 500000 },
      { fecha: '2027-02-05', descripcion: 'Pago <internet> & más', referencia: null, valor: -80000.5 },
      { fecha: '2027-02-28', descripcion: 'Intereses', referencia: null, valor: 1200 },
    ])
    expect(leido).toMatchObject({ saldo_inicial: 1000000, saldo_final: 1421199.5, errores: [] })
  })

  it('respeta el calendario de 1904 de los Excel de Mac antiguos', () => {
    expect(leerArchivoExtracto(xlsx({ fechas1904: true }))[2][0]).toBe('2027-02-03')
  })

  it('rechaza lo que no puede leer, diciendo qué hacer', () => {
    const falla = (b: Uint8Array) => {
      try {
        leerArchivoExtracto(b)
      } catch (e) {
        expect(e).toBeInstanceOf(ErrorExtracto)
        return (e as Error).message
      }
      throw new Error('no falló')
    }
    expect(falla(bytes('%PDF-1.7 ...'))).toMatch(/PDF no se puede leer/)
    expect(falla(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toMatch(/Excel antiguo \(\.xls\)/)
    expect(falla(bytes('<html><body><table><tr><td>Fecha</td></tr></table></body></html>'))).toMatch(/página web guardada como Excel/)
    expect(falla(bytes('  <?xml version="1.0"?><Workbook/>'))).toMatch(/página web guardada como Excel/)
    expect(falla(new Uint8Array())).toMatch(/vacío/)
    expect(falla(bytes('\n\n;;\n'))).toMatch(/no trae movimientos/)
    expect(falla(zipSync({ 'hola.txt': strToU8('hola') }))).toMatch(/No pude abrir ese archivo de Excel/)
    expect(falla(new Uint8Array(10 * 1024 * 1024 + 1))).toMatch(/10 MB/)
  })

  it('las fechas: día/mes/año, mes/día/año, año-mes-día, con mes en letras y con hora', () => {
    expect(leerFecha('3/2/2027', 'dma')).toBe('2027-02-03')
    expect(leerFecha('03-02-27', 'dma')).toBe('2027-02-03')
    expect(leerFecha('03.02.2027', 'dma')).toBe('2027-02-03')
    expect(leerFecha('2/3/2027', 'mda')).toBe('2027-02-03')
    expect(leerFecha('2027-02-03', 'mda')).toBe('2027-02-03')
    expect(leerFecha('2027/02/03 14:35:10', 'dma')).toBe('2027-02-03')
    expect(leerFecha('2027-02-03T00:00:00', 'dma')).toBe('2027-02-03')
    expect(leerFecha('20270203', 'dma')).toBe('2027-02-03')
    expect(leerFecha(20270203, 'dma')).toBe('2027-02-03')
    expect(leerFecha('03-feb-2027', 'dma')).toBe('2027-02-03')
    expect(leerFecha('3 FEB. 27', 'dma')).toBe('2027-02-03')
    expect(leerFecha('03 febrero 2027', 'dma')).toBe('2027-02-03')
    expect(leerFecha('29/02/2027', 'dma')).toBeNull()
    expect(leerFecha('13/13/2027', 'dma')).toBeNull()
    expect(leerFecha('Totales', 'dma')).toBeNull()
    expect(leerFecha('', 'dma')).toBeNull()
    expect(leerFecha(46421, 'dma')).toBeNull()
  })

  it('adivina mes/día/año cuando el segundo número pasa de 12', () => {
    const { formato, leido } = leer('Date;Description;Amount\n02/03/2027;A;10\n02/15/2027;B;20\n')
    expect(formato.orden_fecha).toBe('mda')
    expect(leido.lineas.map((l) => l.fecha)).toEqual(['2027-02-03', '2027-02-15'])
  })

  it('los números: miles con punto o con coma, signo, paréntesis y símbolo de pesos', () => {
    expect(leerNumero('1.234,56', ',')).toBe(1234.56)
    expect(leerNumero('1,234.56', '.')).toBe(1234.56)
    expect(leerNumero('$ 1.234.567', ',')).toBe(1234567)
    expect(leerNumero('-80.000,00', ',')).toBe(-80000)
    expect(leerNumero('−80.000', ',')).toBe(-80000)
    expect(leerNumero('80.000,00-', ',')).toBe(-80000)
    expect(leerNumero('(80.000,00)', ',')).toBe(-80000)
    expect(leerNumero('+1.000', ',')).toBe(1000)
    expect(leerNumero('1 234,5', ',')).toBe(1234.5)
    expect(leerNumero('COP 1.000', ',')).toBe(1000)
    expect(leerNumero(1234.567, ',')).toBe(1234.57)
    expect(leerNumero('', ',')).toBeNull()
    expect(leerNumero('abc', ',')).toBeNull()
    expect(leerNumero('1.2.3,4,5', ',')).toBeNull()
    expect(leerNumero(undefined, ',')).toBeNull()
  })

  it('sin títulos no adivina: hay que decir qué es cada columna', () => {
    const tabla = leerArchivoExtracto(bytes('03/02/2027;Abono;1.000\n05/02/2027;Pago;-20\n'))
    const formato = adivinarFormato(tabla)
    expect(formato).toMatchObject({ encabezado: -1, fecha: null, descripcion: null, valor: null })
    expect(faltaEnFormato(formato)).toBe('Di cuál columna trae la fecha.')
    expect(aplicarFormato(tabla, formato).lineas).toEqual([])
    const aMano: FormatoExtracto = { ...formato, fecha: 0, descripcion: 1, valor: 2 }
    expect(faltaEnFormato(aMano)).toBeNull()
    expect(aplicarFormato(tabla, aMano).lineas.map((l) => l.valor)).toEqual([1000, -20])
    expect(faltaEnFormato({ ...aMano, valor: null, entra: 2 })).toMatch(/dos columnas/)
    expect(faltaEnFormato({ ...aMano, descripcion: null })).toMatch(/descripción/)
  })

  it('el formato guardado solo se reutiliza si el archivo tiene esas columnas', () => {
    const { tabla, formato } = leer(CSV)
    expect(formatoSirve(formato, tabla)).toBe(true)
    expect(formatoSirve({ ...formato, saldo: 9 }, tabla)).toBe(false)
    expect(formatoSirve({ ...formato, encabezado: 40 }, tabla)).toBe(false)
    expect(formatoSirve(null, tabla)).toBe(false)
    expect(formatoSirve({ fecha: 0 } as unknown as FormatoExtracto, tabla)).toBe(false)
  })

  it('propone meses completos, desde donde terminó el extracto anterior', () => {
    expect(periodoSugerido({ desde: '2027-02-03', hasta: '2027-02-25' }, null, '2027-03-10')).toEqual({ desde: '2027-02-01', hasta: '2027-02-28' })
    expect(periodoSugerido({ desde: '2027-02-03', hasta: '2027-02-25' }, '2027-01-31', '2027-03-10')).toEqual({ desde: '2027-02-01', hasta: '2027-02-28' })
    // El mes en curso llega hasta hoy.
    expect(periodoSugerido({ desde: '2027-03-02', hasta: '2027-03-08' }, '2027-02-28', '2027-03-10')).toEqual({ desde: '2027-03-01', hasta: '2027-03-10' })
    // Un mes sin movimientos.
    expect(periodoSugerido({ desde: null, hasta: null }, '2027-01-31', '2027-03-10')).toEqual({ desde: '2027-02-01', hasta: '2027-02-28' })
    expect(periodoSugerido({ desde: null, hasta: null }, null, '2027-03-10')).toBeNull()
  })

  it('dice cuánto falta o sobra para que los saldos cuadren', () => {
    const lineas = [{ valor: 500000 }, { valor: -80000.1 }, { valor: -0.2 }]
    expect(descuadreExtracto(1000, 420999.7, lineas)).toBe(0)
    expect(descuadreExtracto(1000, 421000, lineas)).toBe(0.3)
    expect(descuadreExtracto(0, 0, [])).toBe(0)
  })
})

const RESUMEN: ResumenConciliacion = {
  fecha_corte: '2027-02-28',
  saldo_extracto: 1264000,
  saldo_libros: 1195000,
  en_libros_no_banco: {
    total: -45000,
    partidas: [{ id: 7, comprobante_id: 3, comprobante: 'CE-3', fecha: '2027-02-27', descripcion: 'Pago que el banco aún no descuenta', valor: -45000, origen_tabla: 'movimientos_financieros', origen_id: 9 }],
  },
  en_banco_posterior: {
    total: 24000,
    partidas: [
      { id: 12, comprobante_id: 8, comprobante: 'TR-1', fecha: '2027-03-02', descripcion: 'Consignación', valor: 30000, origen_tabla: 'traslados_tesoreria', origen_id: 1 },
      { id: 14, comprobante_id: 9, comprobante: 'NB-1', fecha: '2027-03-01', descripcion: 'Cuota de manejo', valor: -6000, origen_tabla: 'extracto_clasificaciones', origen_id: 1 },
    ],
  },
  por_explicar: 0,
  lineas_por_explicar: 0,
  diferencia: 0,
}

describe('unit:con-02 el informe de la conciliación', () => {
  it('cuadra: saldo en libros, menos lo que el banco no trae, más lo registrado después = saldo del extracto', () => {
    const r = resumenConciliacion(RESUMEN)
    expect(r.renglones.map((x) => [x.clave, x.valor])).toEqual([
      ['libros', 1195000],
      ['no_banco', 45000],
      ['posterior', 24000],
      ['conciliado', 1264000],
      ['extracto', 1264000],
      ['diferencia', 0],
    ])
    expect(r).toMatchObject({ conciliado: 1264000, diferencia: 0, cuadra: true })
    expect(r.renglones[1].partidas).toHaveLength(1)
    expect(r.renglones[2].partidas).toHaveLength(2)
  })

  it('marca la diferencia si falta explicar algo', () => {
    const r = resumenConciliacion({ ...RESUMEN, saldo_extracto: 1194000, por_explicar: -70000, lineas_por_explicar: 1 })
    expect(r).toMatchObject({ conciliado: 1264000, diferencia: -70000, cuadra: false })
    // Con todo en cero pero una línea del banco sin explicar, tampoco cuadra.
    expect(resumenConciliacion({ ...RESUMEN, lineas_por_explicar: 2 }).cuadra).toBe(false)
  })

  it('sin partidas pendientes el renglón queda en cero, no en «menos cero»', () => {
    const r = resumenConciliacion({ ...RESUMEN, saldo_libros: 1240000, en_libros_no_banco: { total: 0, partidas: [] } })
    expect(Object.is(r.renglones[1].valor, 0)).toBe(true)
    expect(r.cuadra).toBe(true)
  })

  it('ofrece solo los motivos que corresponden a lo que falta por explicar', () => {
    expect(motivosPara({ pendiente: -6000, tipo: 'movimiento' }).map((m) => m.codigo)).toEqual(['gasto_bancario', 'gmf', 'retiro', 'otro'])
    expect(motivosPara({ pendiente: 6000, tipo: 'movimiento' }).map((m) => m.codigo)).toEqual(['intereses', 'consignacion', 'cobro_pedido', 'otro'])
    expect(motivosPara({ pendiente: 6000, tipo: 'saldo_inicial' }).map((m) => m.codigo)).toEqual(['otro'])
  })

  it('para emparejar a mano pone primero el mismo valor y luego lo más cercano en fecha', () => {
    const libro = (id: number, fecha: string, valor: number): MovimientoLibros => ({ id, comprobante_id: id, comprobante: `CE-${id}`, fecha, descripcion: '', valor, origen_tabla: null, origen_id: null })
    const libros = [libro(1, '2027-02-01', -100), libro(2, '2027-02-20', -45000), libro(3, '2027-02-25', -300), libro(4, '2027-02-27', 45000), libro(5, '2027-02-10', -45000)]
    expect(candidatos({ pendiente: -45000, fecha: '2027-02-26' }, libros).map((m) => m.id)).toEqual([2, 5, 3, 1])
    expect(candidatos({ pendiente: 45000, fecha: '2027-02-26' }, libros).map((m) => m.id)).toEqual([4])
  })

  it('el informe para Excel trae el resumen, sus partidas y los movimientos del banco', () => {
    const c: Conciliacion = {
      extracto: { id: 1, cuenta_tesoreria_id: 2, cuenta: 'Banco', desde: '2027-02-01', hasta: '2027-02-28', saldo_inicial: 0, saldo_final: 1264000, archivo_nombre: 'feb.csv', estado: 'cerrada', cerrada_en: '2027-03-05T10:00:00Z', es_ultimo: true },
      tolerancia_dias: 3,
      lineas: [
        { id: 1, orden: 1, tipo: 'movimiento', fecha: '2027-02-09', descripcion: 'Cuota; de manejo', referencia: null, valor: -6000, pendiente: 0, estado: 'emparejada', clasificaciones: [],
          partidas: [{ id: 1, comprobante_linea_id: 14, comprobante_id: 9, comprobante: 'NB-1', fecha: '2027-03-01', descripcion: 'Cuota de manejo', valor: -6000, automatico: false, clasificacion_id: 1 }] },
      ],
      libros: [],
      resumen: RESUMEN,
    }
    const csv = csvConciliacion(c)
    const filas = csv.replace(/^﻿/, '').trim().split('\r\n')
    expect(filas[0]).toBe('Concepto;Fecha;Comprobante;Descripción;Valor')
    expect(filas).toContain('Cuenta;Banco;;;')
    expect(filas).toContain('Periodo;2027-02-01 a 2027-02-28;;;')
    expect(filas).toContain('Saldo en los libros;;;;1195000')
    expect(filas).toContain(';2027-02-27;CE-3;Pago que el banco aún no descuenta;45000')
    expect(filas).toContain('Saldo conciliado;;;;1264000')
    expect(filas).toContain('Diferencia;;;;0')
    expect(filas).toContain('Explicado;2027-02-09;NB-1;"Cuota; de manejo";-6000')
  })
})
