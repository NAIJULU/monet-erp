s=open('scripts/probar-ui.mjs').read()
cab=s[:s.index("  // =========================================================================\n")]
a=s.index("  const sembrarEvento = (db)"); se=s[a:s.index("  }\n",a)+4]
b=s.index("  // Descuentos en las ventas"); bl=s[b:s.index("  // =========================================================================\n  // Fase 6",b)]
shot=lambda n,ind='      ': f"{ind}await capturaLimpia(p, {{ path: `${{CAPTURAS}}/{n}.png` }})\n"
def tras(t,m,n):
    assert t.count(m)==1,(m,t.count(m)); return t.replace(m,m+'      await p.waitForTimeout(600)\n'+shot(n))
bl=tras(bl,"      await p.getByText(/El descuento no puede ser mayor que \\$\\s?8\\.000/).waitFor({ timeout: 5000 })\n","x1-error")
bl=tras(bl,"      await p.getByText(/^Descuento −\\$\\s?18\\.000$/).waitFor({ timeout: 5000 })\n","x2-nuevo")
bl=tras(bl,"      await p.getByRole('alertdialog').getByText(/Total: \\$\\s?162\\.000/).waitFor({ timeout: 5000 })\n","x3-revisar")
bl=tras(bl,"      await p.getByRole('dialog').getByText(/^\\$\\s?160\\.000$/).waitFor({ timeout: 5000 })\n","x4-dialogo")
fin=s[s.rindex("} finally {"):]
open('scripts/corta.mjs','w').write(cab+se+bl+fin)
# vuelta 2
