# Manual práctico de Monet

`index.html` es el manual para la dueña y el equipo: funciones explicadas en palabras sencillas, flujos de trabajo, 10 videos con capítulos y preguntas, errores frecuentes, información pendiente, glosario y lista de práctica. Se abre con doble clic o publicado en cualquier hosting estático (los videos necesitan un servidor que permita saltar dentro del archivo, como Cloudflare Pages).

- `media/*.mp4` y `media/*.jpg`: videos y sus pósteres.
- `media/*.json`: duración, capítulos, marcas de preguntas y rótulos de cada video.
- `media/img/*.webp`: capturas usadas en el manual. `real-*` son del sitio publicado; las demás, de la grabación.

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
