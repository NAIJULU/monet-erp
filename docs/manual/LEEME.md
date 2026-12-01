# Manual práctico de Monet

Publicado en **https://monet-erp.pages.dev/manual/** (se despliega con la app desde `main`).

`public/manual/index.html` es el manual para la dueña y el equipo: funciones explicadas en palabras sencillas, flujos de trabajo, 10 videos con capítulos y preguntas, errores frecuentes, información pendiente, glosario y lista de práctica. También se puede abrir con doble clic desde la carpeta.

- `public/manual/media/*.mp4` y `*.jpg`: videos y sus pósteres.
- `public/manual/media/*.json`: duración, capítulos, marcas de preguntas y rótulos de cada video.
- `public/manual/media/img/*.webp`: capturas. `real-*` son del sitio publicado; las demás, de la grabación.
- El service worker de la app ignora `/manual` (ver `vite.config.ts`): no se precarga ni se sirve como parte de la app.
- Cloudflare Pages no entrega los archivos por partes (responde 200 a los pedidos `Range`). Por eso el reproductor descarga cada video completo (1 a 3 MB) la primera vez que se toca y lo reproduce desde la memoria del navegador: así se puede saltar a cualquier capítulo y funciona en Safari.

## Cómo se grabaron

Con la app compilada desde este repositorio y el Supabase simulado de las pruebas de interfaz (`scripts/supabase-simulado.mjs`), que arranca con los datos iniciales del negocio. Lo que se crea en los videos son datos de ejemplo, y cada video lo indica con la etiqueta «DEMO · datos de ejemplo».

## Volver a grabar (si cambia la app)

Necesita Playwright con Chromium y `ffmpeg`.

```bash
VITE_SUPABASE_URL=https://monet-prueba.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_prueba npx vite build --outDir dist-prueba --emptyOutDir
```

```bash
NODE_PATH=$(npm root -g) node scripts/manual/grabar.mjs
```

```bash
node scripts/manual/armar.mjs
```

`grabar.mjs` acepta nombres de video para grabar solo esos (por ejemplo `pedidos ferias`). Las preguntas de cada video están en el script final de `index.html` (`PREGUNTAS`) y se enlazan con las marcas (`g.marca(...)`) de `grabar.mjs`.
