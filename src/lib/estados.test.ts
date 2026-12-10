import { describe, expect, it } from 'vitest'
import {
  bloqueoProvision,
  bloqueosCierreAnio,
  bloqueosCierreMes,
  csvEstado,
  estadosDelMarco,
  nombreArchivoEstado,
  notasEstados,
  porDepreciar,
  provisionRenta,
  renglonesFlujo,
  renglonesResultados,
  renglonesSituacion,
  textoNotas,
  textoVidaUtil,
  tituloPeriodo,
  unirFilas,
  type FilaEstado,
  type InformeEstados,
  type PeriodoEstados,
  type RevisionAnio,
  type RevisionCierre,
} from './estados'
import { formatoPesos } from './formato'

const fila = (codigo: string, seccion: string, nombre: string, orden: number, valor: number, cuentas: FilaEstado['cuentas'] = []): FilaEstado => ({
  codigo,
  seccion,
  nombre,
  orden,
  valor,
  sin_clasificar: false,
  cuentas,
})

/** Un periodo sencillo: caja y un equipo, una deuda, capital y el resultado del año. */
function periodo(anio: number, ventas: number): PeriodoEstados {
  const costos = -ventas * 0.4
  const gastos = -ventas * 0.1
  const resultado = ventas + costos + gastos
  return {
    desde: `${anio}-01-01`,
    hasta: `${anio}-12-31`,
    situacion: {
      filas: [
        fila('efectivo', 'activo_corriente', 'Efectivo y equivalentes', 10, 1_000_000 + resultado, [
          { codigo: '110505', nombre: 'Caja general', valor: 400_000 },
          { codigo: '111005', nombre: 'Banco', valor: 600_000 + resultado },
        ]),
        fila('equipos', 'activo_no_corriente', 'Propiedades, planta y equipo', 60, 2_000_000),
        fila('proveedores', 'pasivo_corriente', 'Proveedores y cuentas por pagar', 110, 500_000),
        fila('capital', 'patrimonio', 'Capital', 210, 2_500_000),
        fila('resultado_periodo', 'patrimonio', 'Resultado del periodo', 240, resultado),
      ],
      activo: 3_000_000 + resultado,
      pasivo: 500_000,
      patrimonio: 2_500_000 + resultado,
      cuadra: true,
    },
    resultados: {
      filas: [
        fila('ingresos_ordinarios', 'ingresos', 'Ingresos de actividades ordinarias', 310, ventas),
        fila('costo_ventas', 'costos', 'Costo de ventas', 320, costos),
        fila('gastos_administracion', 'gastos', 'Gastos de administración', 340, gastos),
      ],
      ingresos: ventas,
      costos,
      utilidad_bruta: ventas + costos,
      gastos,
      utilidad_operacional: resultado,
      otros: 0,
      antes_de_impuestos: resultado,
      impuestos: 0,
      resultado,
    },
    patrimonio: {
      filas: [
        { codigo: 'capital', nombre: 'Capital', orden: 210, inicial: 2_500_000, movimiento: 0, final: 2_500_000 },
        { codigo: 'resultado_periodo', nombre: 'Resultado del periodo', orden: 240, inicial: 0, movimiento: resultado, final: resultado },
      ],
      inicial: 2_500_000,
      movimiento: resultado,
      final: 2_500_000 + resultado,
    },
    flujo: {
      operacion: [
        { codigo: 'resultado', nombre: 'Resultado del periodo', valor: resultado },
        { codigo: 'proveedores', nombre: 'Proveedores y cuentas por pagar', valor: 0 },
      ],
      inversion: [],
      financiacion: [],
      total_operacion: resultado,
      total_inversion: 0,
      total_financiacion: 0,
      efectivo_inicial: 1_000_000,
      efectivo_final: 1_000_000 + resultado,
      variacion: resultado,
      concilia: true,
    },
  }
}

function informe(d: Partial<InformeEstados> = {}): InformeEstados {
  return {
    anio: 2028,
    mes: 12,
    marco: 'grupo3',
    estado_contabilidad: 'oficial',
    fecha_inicio: '2027-02-01',
    anio_cerrado: false,
    actual: periodo(2028, 10_000_000),
    anterior: periodo(2027, 6_000_000),
    nota_anterior: null,
    sin_clasificar: 0,
    notas: {
      formula_costo: 'peps',
      metodo_depreciacion: 'linea_recta',
      equipos: [
        { descripcion: 'Congelador horizontal', costo: 2_000_000, vida_util_meses: 60, uso: 'planta', valor_residual: 0 },
        { descripcion: 'Computador', costo: 1_500_000, vida_util_meses: null, uso: null, valor_residual: 0 },
      ],
    },
    ...d,
  }
}

const PRIMER_ANIO = 'Primer año de la contabilidad: no hay cifras del año anterior para comparar.'
const primerAnio = () => informe({ anio: 2027, actual: periodo(2027, 6_000_000), anterior: null, nota_anterior: PRIMER_ANIO })

describe('el año y el anterior, uno al lado del otro (unit:ef-01)', () => {
  it('cada renglón trae el valor del año y el del anterior', () => {
    const r = renglonesResultados(informe())
    const ingresos = r.find((x) => x.nombre === 'Ingresos de actividades ordinarias')!
    expect([ingresos.actual, ingresos.anterior]).toEqual([10_000_000, 6_000_000])
    const total = r.at(-1)!
    expect(total).toMatchObject({ tipo: 'total', nombre: 'Utilidad del periodo', actual: 5_000_000, anterior: 3_000_000 })
  })

  it('en el primer año la columna anterior va vacía, no en cero', () => {
    const i = primerAnio()
    for (const r of [...renglonesSituacion(i), ...renglonesResultados(i), ...renglonesFlujo(i)]) expect(r.anterior).toBeNull()
    expect(csvEstado('resultados', i)).toContain(PRIMER_ANIO)
    expect(csvEstado('resultados', i).split('\r\n')[0]).toBe('﻿Renglón;2027')
  })

  it('un renglón que solo existió el año anterior sale con cero en el año', () => {
    const anterior = periodo(2027, 6_000_000)
    anterior.resultados.filas.push(fila('otros_gastos', 'otros', 'Otros gastos', 370, -50_000))
    const unidas = unirFilas(periodo(2028, 10_000_000).resultados.filas, anterior.resultados.filas)
    expect(unidas.find((f) => f.codigo === 'otros_gastos')).toMatchObject({ actual: 0, anterior: -50_000 })
    expect(unidas.map((f) => f.codigo)).toEqual(['ingresos_ordinarios', 'costo_ventas', 'gastos_administracion', 'otros_gastos'])
  })

  it('la situación financiera suma por sección y cierra con activo = pasivo + patrimonio', () => {
    const r = renglonesSituacion(informe())
    const de = (nombre: string) => r.find((x) => x.nombre === nombre)!
    expect(de('Total activo corriente').actual).toBe(6_000_000)
    expect(de('Total activo').actual).toBe(8_000_000)
    expect(de('Total pasivo y patrimonio').actual).toBe(8_000_000)
    expect(de('Total pasivo y patrimonio').anterior).toBe(6_000_000)
    // Las secciones sin renglones no aparecen.
    expect(r.some((x) => x.nombre === 'Pasivo no corriente')).toBe(false)
  })

  it('con cuentas, cada renglón de varias cuentas las muestra debajo', () => {
    const r = renglonesSituacion(informe(), true)
    const n = r.findIndex((x) => x.nombre === 'Efectivo y equivalentes')
    expect(r[n + 1]).toMatchObject({ tipo: 'cuenta', nombre: '110505 Caja general', actual: 400_000, anterior: 400_000 })
    expect(r[n + 2]).toMatchObject({ tipo: 'cuenta', nombre: '111005 Banco' })
    // Las cuentas no se suman dos veces en el subtotal.
    expect(r.find((x) => x.nombre === 'Total activo corriente')!.actual).toBe(6_000_000)
  })

  it('una pérdida se llama pérdida', () => {
    const i = informe()
    i.actual.resultados.resultado = -1
    expect(renglonesResultados(i).at(-1)!.nombre).toBe('Pérdida del periodo')
  })

  it('el flujo de efectivo va de la operación al efectivo final', () => {
    const r = renglonesFlujo(informe())
    expect(r[0]).toMatchObject({ tipo: 'titulo', nombre: 'Actividades de operación' })
    expect(r.some((x) => x.nombre === 'Actividades de inversión')).toBe(false)
    expect(r.at(-1)).toMatchObject({ nombre: 'Efectivo al final', actual: 6_000_000, anterior: 4_000_000 })
  })

  it('el título dice la fecha o el periodo', () => {
    const p = { desde: '2027-01-01', hasta: '2027-06-30' }
    expect(tituloPeriodo('situacion', p)).toBe('Al 30 de junio de 2027')
    expect(tituloPeriodo('resultados', p)).toBe('Del 1 de enero al 30 de junio de 2027')
  })
})

describe('qué estados se presentan según el marco (unit:ef-02)', () => {
  it('el Grupo 2 agrega cambios en el patrimonio y flujos de efectivo', () => {
    expect(estadosDelMarco('grupo2')).toEqual(['situacion', 'resultados', 'patrimonio', 'flujo', 'notas'])
  })
  it('el Grupo 3 y el marco por definir muestran los comunes', () => {
    expect(estadosDelMarco('grupo3')).toEqual(['situacion', 'resultados', 'notas'])
    expect(estadosDelMarco('por_definir')).toEqual(['situacion', 'resultados', 'notas'])
  })
})

describe('archivos de los estados', () => {
  it('el CSV trae las dos columnas y las cuentas con sangría', () => {
    const lineas = csvEstado('situacion', informe()).split('\r\n')
    expect(lineas[0]).toBe('﻿Renglón;2028;2027')
    expect(lineas).toContain('Activo corriente;;')
    expect(lineas).toContain('    110505 Caja general;400000;400000')
    expect(lineas).toContain('Total activo;8000000;6000000')
  })
  it('el de cambios en el patrimonio trae los dos años', () => {
    const lineas = csvEstado('patrimonio', informe()).split('\r\n')
    expect(lineas[0]).toBe('﻿Año;Renglón;Saldo inicial;Movimiento del periodo;Saldo final')
    expect(lineas).toContain('2028;Total patrimonio;2500000;5000000;7500000')
    expect(lineas).toContain('2027;Capital;2500000;0;2500000')
  })
  it('el nombre del archivo dice el estado y el periodo', () => {
    expect(nombreArchivoEstado('resultados', { anio: 2027, mes: 6 })).toBe('estado-de-resultados-2027-06.csv')
    expect(nombreArchivoEstado('notas', { anio: 2027, mes: 12 })).toBe('notas-2027-12.txt')
  })
})

describe('notas a los estados', () => {
  const negocio = { nombre: 'Alimentos Monet S.A.S.', nit: '901.000.000-1', ciudad: 'Medellín' }
  it('dicen quién informa, el marco, la fórmula de costo y la vida útil de cada equipo', () => {
    const texto = textoNotas(notasEstados(informe(), negocio))
    expect(texto).toContain('Alimentos Monet S.A.S., NIT 901.000.000-1, Medellín.')
    expect(texto).toContain('Grupo 3')
    expect(texto).toContain('primeras en entrar, primeras en salir')
    expect(texto).toContain(`Congelador horizontal: costo ${formatoPesos(2_000_000)}, 60 meses (5 años), uso en producción.`)
    expect(texto).toContain(`Computador: costo ${formatoPesos(1_500_000)}, vida útil por definir (todavía no se deprecia).`)
    expect(texto).not.toContain('práctica')
  })
  it('en práctica y en el primer año lo dicen', () => {
    const texto = textoNotas(notasEstados({ ...primerAnio(), estado_contabilidad: 'practica', marco: 'por_definir' }, null))
    expect(texto).toContain('La empresa.')
    expect(texto).toContain('La contabilidad está en práctica')
    expect(texto).toContain(PRIMER_ANIO)
    expect(texto).toContain('está por definir')
  })
  it('la vida útil se lee en meses y en años', () => {
    expect(textoVidaUtil(60)).toBe('60 meses (5 años)')
    expect(textoVidaUtil(12)).toBe('12 meses (1 año)')
    expect(textoVidaUtil(18)).toBe('18 meses')
    expect(textoVidaUtil(1)).toBe('1 mes')
    expect(textoVidaUtil(null)).toBe('vida útil por definir')
  })
})

describe('cierre de mes y de año', () => {
  const mes: RevisionCierre = {
    anio: 2027,
    mes: 3,
    estado: 'abierto',
    mes_en_curso: false,
    por_contabilizar: 0,
    anteriores_abiertos: 0,
    anio_cerrado: false,
    depreciacion: { total: 0, equipos: [] },
    equipos_sin_datos: [{ id: 1, descripcion: 'Computador' }],
    bancos_sin_conciliar: [],
  }
  const anio: RevisionAnio = {
    anio: 2027,
    terminado: true,
    cerrado: false,
    cerrado_en: null,
    meses_abiertos: 0,
    por_contabilizar: 0,
    anio_anterior_abierto: null,
    posterior_cerrado: false,
    antes_de_impuestos: 3_000_000,
    impuestos: 0,
    resultado: 3_000_000,
    regimen_empresa: 'ordinario',
    tarifa_renta: 35,
    tarifa_renta_confirmada: true,
    provision: null,
    cuentas_inactivas: [],
  }

  it('un equipo sin vida útil no impide cerrar el mes; lo pendiente por contabilizar sí', () => {
    expect(bloqueosCierreMes(mes)).toEqual([])
    expect(bloqueosCierreMes({ ...mes, por_contabilizar: 2, anteriores_abiertos: 1 })).toEqual([
      'Hay 2 registros por contabilizar.',
      'Hay meses anteriores sin cerrar: se cierran en orden.',
    ])
  })

  it('unit:fe-02 con la facturación encendida, una venta sin factura o un documento sin venta impiden cerrar', () => {
    expect(bloqueosCierreMes({ ...mes, ventas_sin_factura: 0, facturas_sin_venta: 0 })).toEqual([])
    expect(bloqueosCierreMes({ ...mes, ventas_sin_factura: 1, facturas_sin_venta: 2 })).toEqual([
      'Hay una venta del mes sin su factura.',
      'Hay 2 documentos electrónicos sin su venta o su compra.',
    ])
    expect(bloqueosCierreMes({ ...mes, ventas_sin_factura: 3, facturas_sin_venta: 1 })).toEqual([
      'Hay 3 ventas del mes sin su factura.',
      'Hay un documento electrónico sin su venta o su compra.',
    ])
  })

  it('el año se cierra terminado, con sus meses cerrados y en orden', () => {
    expect(bloqueosCierreAnio(anio)).toEqual([])
    expect(bloqueosCierreAnio({ ...anio, terminado: false, meses_abiertos: 1, anio_anterior_abierto: 2026, cuentas_inactivas: ['413505 Ventas'] })).toEqual([
      'El año 2027 todavía no termina.',
      'Primero se cierra el año 2026.',
      'Queda un mes sin cerrar.',
      'La cuenta 413505 Ventas tiene saldo y está desactivada: actívala para poder cerrarla.',
    ])
  })

  it('la provisión de renta pide régimen ordinario y tarifa confirmada', () => {
    expect(bloqueoProvision(anio)).toBeNull()
    expect(bloqueoProvision({ ...anio, tarifa_renta_confirmada: false })).toContain('confirmar la tarifa')
    expect(bloqueoProvision({ ...anio, regimen_empresa: 'por_definir' })).toContain('régimen')
    expect(bloqueoProvision({ ...anio, regimen_empresa: 'simple' })).toContain('SIMPLE')
    expect(bloqueoProvision({ ...anio, terminado: false })).toContain('termine')
    expect(bloqueoProvision({ ...anio, cerrado: true })).toContain('cerrado')
  })

  it('la provisión es la utilidad por la tarifa, a dos decimales', () => {
    expect(provisionRenta(3_000_000, 35)).toBe(1_050_000)
    expect(provisionRenta(1_000.01, 35)).toBe(350)
    expect(provisionRenta(333.33, 33)).toBe(110)
  })

  it('lo que falta por depreciar descuenta el valor final y lo ya desgastado', () => {
    expect(porDepreciar({ costo: 1_200_000, valor_residual: 200_000, depreciado: 250_000 })).toBe(750_000)
    expect(porDepreciar({ costo: 1_000_000, valor_residual: 0, depreciado: 1_000_000.004 })).toBe(0)
  })
})
