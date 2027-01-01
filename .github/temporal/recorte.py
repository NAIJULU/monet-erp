import sys
l=open('scripts/probar-ui.mjs').read().split('\n')
i=next(k for k,x in enumerate(l) if 'ui:xml-01 «Cargar factura»' in x)
a=max(k for k in range(i) if l[k]=='  {'); b=next(k for k in range(i,len(l)) if l[k]=='  }')
t=l.index('try {'); f=next(k for k,x in enumerate(l) if x.startswith('} finally'))
s='\n'.join(l[:t+1]+l[a:b+1]+l[f:])
if sys.argv[1]=='espera':
    m="      if (await hoja.getByRole('group', { name: 'Soportes del comprobante' }).count()) throw"
    assert s.count(m)==1
    s=s.replace(m,"      await p.waitForTimeout(1500)\n      console.log('CO-4 =>', JSON.stringify(db.comprobantes.filter((c) => c.origen_tabla === 'compras').map((c) => [c.numero, c.origen_id])), JSON.stringify(db.compras.map((c) => [c.id, Boolean(c.xml_path), c.soporte_path])))\n"+m)
open('scripts/recorte-ui.mjs','w').write(s)
