import { Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { NOMBRE_TIPO_DOCUMENTO, type TipoDocumento } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import {
  FORMATOS_EXOGENA,
  NOMBRE_COLUMNA,
  NOMBRE_FORMATO,
  type ColumnaCuenta,
  type ConfigExogena as Config,
  type FormatoConfig,
  type FormatoExogena,
} from '@/lib/exogena'
import { useCuentas } from '@/lib/queries/contabilidad'
import { useConfigExogena, useGuardarExogenaConfig, type CambiosExogena } from '@/lib/queries/exogena'
import { SelectorCuenta } from './SelectorCuenta'

const SIN_CONCEPTO = 'ninguno'

function useGuardar() {
  const guardar = useGuardarExogenaConfig()
  return {
    pendiente: guardar.isPending,
    enviar: (cambios: CambiosExogena, aviso = 'Guardado.') =>
      guardar.mutate(cambios, { onSuccess: () => toast.success(aviso), onError: (e) => toast.error(mensajeError(e)) }),
  }
}

function Estado({ confirmado }: { confirmado: boolean }) {
  return confirmado ? <Badge variant="success">Confirmado</Badge> : <Badge variant="warning">Por confirmar</Badge>
}

/** Cómo se arma la exógena: códigos, topes, conceptos y a qué concepto va cada cuenta. Todo llega por confirmar. */
export function ConfigExogena({ edita }: { edita: boolean }) {
  const config = useConfigExogena()
  const [formato, setFormato] = useState<FormatoExogena>('1001')

  if (config.isPending) return <ListaCargando />
  if (config.isError) return <ErrorCarga error={config.error} alReintentar={() => config.refetch()} />
  const f = config.data.formatos.find((x) => x.formato === formato)

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Los formatos, los conceptos y las cuentas se sembraron de la Resolución DIAN 227 de 2025 y quedan <strong>por confirmar</strong> por quien
        lleva la contabilidad. Lo que la resolución no trae (códigos de tipo de documento y de país) se llena con la especificación técnica del año.
      </p>
      <Ajustes key={JSON.stringify(config.data.ajustes)} config={config.data} edita={edita} />
      <Field className="sm:max-w-md">
        <FieldLabel htmlFor="cfg-exo-formato">Formato</FieldLabel>
        <Select value={formato} onValueChange={(v) => setFormato(v as FormatoExogena)}>
          <SelectTrigger id="cfg-exo-formato" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FORMATOS_EXOGENA.map((x) => (
              <SelectItem key={x} value={x}>
                {x} · {NOMBRE_FORMATO[x]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {f && <Formato key={JSON.stringify(f)} f={f} edita={edita} />}
      {f?.usa_concepto && <Conceptos config={config.data} formato={formato} edita={edita} />}
      <Cuentas config={config.data} formato={formato} usaConcepto={Boolean(f?.usa_concepto)} edita={edita} />
    </div>
  )
}

function Ajustes({ config, edita }: { config: Config; edita: boolean }) {
  const { enviar, pendiente } = useGuardar()
  const [tipos, setTipos] = useState(config.ajustes.tipos_documento)
  const [pais, setPais] = useState(config.ajustes.pais_colombia ?? '')

  const guardar = (confirmado: boolean) =>
    enviar({ ajustes: { tipos_documento: tipos, pais_colombia: pais.trim() || null, confirmado } }, confirmado ? 'Códigos confirmados.' : 'Guardado.')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Códigos de la DIAN <Estado confirmado={config.ajustes.confirmado} />
        </CardTitle>
        <CardDescription>Cómo se escribe en la exógena cada tipo de documento de la app, y el código de Colombia.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          {(Object.keys(NOMBRE_TIPO_DOCUMENTO) as TipoDocumento[]).map((t) => (
            <Field key={t}>
              <FieldLabel htmlFor={`exo-td-${t}`}>{NOMBRE_TIPO_DOCUMENTO[t]}</FieldLabel>
              <Input
                id={`exo-td-${t}`}
                inputMode="numeric"
                maxLength={3}
                disabled={!edita}
                value={tipos[t] ?? ''}
                onChange={(e) => setTipos((x) => ({ ...x, [t]: e.target.value.replace(/\D/g, '') || undefined }))}
              />
            </Field>
          ))}
          <Field>
            <FieldLabel htmlFor="exo-pais">País (Colombia)</FieldLabel>
            <Input id="exo-pais" inputMode="numeric" maxLength={4} disabled={!edita} value={pais} onChange={(e) => setPais(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>
        <FieldDescription>El país se usa para los terceros con NIT, cédula o cédula de extranjería que no tengan otro país anotado.</FieldDescription>
        {edita && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" disabled={pendiente} onClick={() => guardar(false)}>
              Guardar
            </Button>
            <Button disabled={pendiente} onClick={() => guardar(true)}>
              Confirmar códigos
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Formato({ f, edita }: { f: FormatoConfig; edita: boolean }) {
  const { enviar, pendiente } = useGuardar()
  const [tope, setTope] = useState<number | null>(f.tope_uvt)
  const [tipo, setTipo] = useState(f.cuantias_tipo_documento ?? '')
  const [numero, setNumero] = useState(f.cuantias_numero ?? '')
  const [nombre, setNombre] = useState(f.cuantias_nombre ?? '')

  const guardar = (confirmado: boolean) =>
    enviar(
      {
        formatos: [
          {
            formato: f.formato,
            tope_uvt: tope,
            cuantias_tipo_documento: tipo.trim() || null,
            cuantias_numero: numero.trim() || null,
            cuantias_nombre: nombre.trim() || null,
            confirmado,
          },
        ],
      },
      confirmado ? `Formato ${f.formato} confirmado.` : 'Guardado.',
    )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {f.formato} · {f.nombre} <Estado confirmado={f.confirmado} />
        </CardTitle>
        <CardDescription>{f.fuente ? `Fuente: ${f.fuente}.` : 'Sin fuente anotada.'}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field>
            <FieldLabel htmlFor="exo-tope">Tope de cuantías menores (UVT)</FieldLabel>
            <CampoCantidad id="exo-tope" valor={tope} alCambiar={setTope} decimales={2} disabled={!edita} />
          </Field>
          <Field>
            <FieldLabel htmlFor="exo-c-tipo">Tipo de documento</FieldLabel>
            <Input id="exo-c-tipo" inputMode="numeric" maxLength={3} disabled={!edita} value={tipo} onChange={(e) => setTipo(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field>
            <FieldLabel htmlFor="exo-c-numero">Número</FieldLabel>
            <Input id="exo-c-numero" inputMode="numeric" disabled={!edita} value={numero} onChange={(e) => setNumero(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field>
            <FieldLabel htmlFor="exo-c-nombre">Nombre</FieldLabel>
            <Input id="exo-c-nombre" disabled={!edita} value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </Field>
        </div>
        <FieldDescription>
          Quien en el año no llega al tope se suma en una fila con este documento y nombre. Sin tope, se reporta a cada uno (las ventas de feria
          siempre van juntas).
        </FieldDescription>
        {edita && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" disabled={pendiente} onClick={() => guardar(false)}>
              Guardar
            </Button>
            <Button disabled={pendiente} onClick={() => guardar(true)}>
              Confirmar formato
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Conceptos({ config, formato, edita }: { config: Config; formato: FormatoExogena; edita: boolean }) {
  const { enviar, pendiente } = useGuardar()
  const [codigo, setCodigo] = useState('')
  const [nombre, setNombre] = useState('')
  const conceptos = config.conceptos.filter((c) => c.formato === formato)
  const porConfirmar = conceptos.filter((c) => !c.confirmado)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Conceptos</CardTitle>
        <CardDescription>Los códigos con que se agrupa lo reportado. Se agregan los que use el negocio.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="divide-y divide-border">
          {conceptos.map((c) => (
            <li key={c.codigo} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1">
                <span className="font-medium tabular-nums">{c.codigo}</span> {c.nombre}
                {c.fuente && <span className="block text-xs text-muted-foreground">{c.fuente}</span>}
              </div>
              <Estado confirmado={c.confirmado} />
              {edita && (
                <div className="flex gap-2">
                  {!c.confirmado && (
                    <Button size="sm" variant="outline" disabled={pendiente} onClick={() => enviar({ conceptos: [{ ...c, confirmado: true }] }, 'Concepto confirmado.')}>
                      Confirmar
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={pendiente} onClick={() => enviar({ conceptos: [{ formato, codigo: c.codigo, quitar: true }] }, 'Concepto quitado.')}>
                    Quitar
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {edita && (
          <>
            {porConfirmar.length > 1 && (
              <Button
                variant="outline"
                className="self-start"
                disabled={pendiente}
                onClick={() => enviar({ conceptos: porConfirmar.map((c) => ({ ...c, confirmado: true })) }, 'Conceptos confirmados.')}
              >
                Confirmar los {porConfirmar.length} conceptos
              </Button>
            )}
            <div className="grid gap-2 sm:grid-cols-[8rem_1fr_auto] sm:items-end">
              <Field>
                <FieldLabel htmlFor="exo-nuevo-codigo">Código</FieldLabel>
                <Input id="exo-nuevo-codigo" inputMode="numeric" maxLength={4} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Field>
                <FieldLabel htmlFor="exo-nuevo-nombre">Nombre</FieldLabel>
                <Input id="exo-nuevo-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
              </Field>
              <Button
                disabled={pendiente || codigo.length !== 4 || !nombre.trim()}
                onClick={() => {
                  enviar({ conceptos: [{ formato, codigo, nombre: nombre.trim(), confirmado: true }] }, 'Concepto agregado.')
                  setCodigo('')
                  setNombre('')
                }}
              >
                <Plus data-icon="inline-start" />
                Agregar
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function Cuentas({ config, formato, usaConcepto, edita }: { config: Config; formato: FormatoExogena; usaConcepto: boolean; edita: boolean }) {
  const cuentas = useCuentas()
  const { enviar, pendiente } = useGuardar()
  const [nueva, setNueva] = useState<number | null>(null)
  const asignadas = config.cuentas.filter((c) => c.formato === formato)
  const conceptos = config.conceptos.filter((c) => c.formato === formato)
  const porConfirmar = asignadas.filter((c) => !c.confirmado)
  const columnas: ColumnaCuenta[] = formato === '1001' ? ['valor', 'no_deducible', 'retencion', 'asumida'] : ['valor']

  if (cuentas.isPending) return <ListaCargando filas={2} />
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} alReintentar={() => cuentas.refetch()} />
  const cuentaDe = (id: number) => cuentas.data.find((c) => c.id === id)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cuentas que suman en este formato</CardTitle>
        <CardDescription>
          Lo que no esté aquí no se reporta. {formato === '1001' && 'Solo cuentan los movimientos de compras, gastos y notas con tercero.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {asignadas.length === 0 && <p className="text-sm text-muted-foreground">Ninguna cuenta asignada.</p>}
        <ul className="divide-y divide-border">
          {asignadas.map((a) => {
            const c = cuentaDe(a.cuenta_id)
            const cambiar = (cambio: { columna?: ColumnaCuenta; concepto?: string | null; confirmado?: boolean }) =>
              enviar({ cuentas: [{ formato, cuenta_id: a.cuenta_id, columna: a.columna, concepto: a.concepto, confirmado: a.confirmado, ...cambio }] })
            return (
              <li key={a.id} className="flex flex-col gap-2 py-2 lg:flex-row lg:items-center lg:gap-3">
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{c ? `${c.codigo} ${c.nombre}` : `Cuenta #${a.cuenta_id}`}</span>
                </div>
                {formato === '1001' &&
                  (edita ? (
                    <Select value={a.columna} onValueChange={(v) => cambiar({ columna: v as ColumnaCuenta, concepto: v === 'valor' || v === 'no_deducible' ? a.concepto : null })}>
                      <SelectTrigger className="w-full lg:w-48" aria-label={`Columna de ${c?.codigo ?? a.cuenta_id}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {columnas.map((x) => (
                          <SelectItem key={x} value={x}>
                            {NOMBRE_COLUMNA[x]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-sm text-muted-foreground">{NOMBRE_COLUMNA[a.columna]}</span>
                  ))}
                {usaConcepto &&
                  (a.columna === 'valor' || a.columna === 'no_deducible') &&
                  (edita ? (
                    <Select value={a.concepto ?? SIN_CONCEPTO} onValueChange={(v) => cambiar({ concepto: v === SIN_CONCEPTO ? null : v })}>
                      <SelectTrigger className="w-full lg:w-64" aria-label={`Concepto de ${c?.codigo ?? a.cuenta_id}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SIN_CONCEPTO}>Sin concepto</SelectItem>
                        {conceptos.map((x) => (
                          <SelectItem key={x.codigo} value={x.codigo}>
                            {x.codigo} · {x.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-sm text-muted-foreground">{a.concepto ?? 'Sin concepto'}</span>
                  ))}
                <Estado confirmado={a.confirmado} />
                {edita && (
                  <div className="flex gap-2">
                    {!a.confirmado && (
                      <Button size="sm" variant="outline" disabled={pendiente} onClick={() => cambiar({ confirmado: true })}>
                        Confirmar
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={pendiente} onClick={() => enviar({ cuentas: [{ formato, cuenta_id: a.cuenta_id, quitar: true }] }, 'Cuenta quitada.')}>
                      Quitar
                    </Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {edita && (
          <>
            {porConfirmar.length > 1 && (
              <Button
                variant="outline"
                className="self-start"
                disabled={pendiente}
                onClick={() =>
                  enviar(
                    { cuentas: porConfirmar.map((a) => ({ formato, cuenta_id: a.cuenta_id, columna: a.columna, concepto: a.concepto, confirmado: true })) },
                    'Cuentas confirmadas.',
                  )
                }
              >
                Confirmar las {porConfirmar.length} cuentas
              </Button>
            )}
            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field>
                <FieldLabel htmlFor="exo-nueva-cuenta">Agregar una cuenta</FieldLabel>
                <SelectorCuenta id="exo-nueva-cuenta" cuentas={cuentas.data} valor={nueva} alCambiar={setNueva} />
              </Field>
              <Button
                disabled={pendiente || nueva === null}
                onClick={() => {
                  enviar({ cuentas: [{ formato, cuenta_id: nueva!, columna: 'valor', concepto: null, confirmado: false }] }, 'Cuenta agregada.')
                  setNueva(null)
                }}
              >
                <Plus data-icon="inline-start" />
                Agregar
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
