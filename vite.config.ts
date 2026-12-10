/// <reference types="vitest/config" />
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { marcaDe } from './src/lib/marca-base.ts'

export default defineConfig(({ mode }) => {
  // El nombre del negocio: VITE_NEGOCIO_NOMBRE y VITE_NEGOCIO_LEMA (src/lib/marca.ts).
  const marca = marcaDe(loadEnv(mode, process.cwd(), 'VITE_NEGOCIO_'))
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'marca-del-negocio',
        transformIndexHtml: (html: string) => html.replaceAll('%NOMBRE_NEGOCIO%', marca.nombre),
      },
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
        manifest: {
          name: `${marca.nombre} · Gestión`,
          short_name: marca.nombre,
          description: `MiniERP de ${marca.nombre}: pedidos, inventario, costos y finanzas.`,
          lang: 'es-CO',
          id: '/',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          background_color: '#fbf7f0',
          theme_color: '#1f4d2b',
          icons: [
            { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // Solo fuentes latinas: las de otros alfabetos se descargan si alguna vez se necesitan.
          globPatterns: ['**/*.{js,css,html,svg,png}', '**/*-latin-wght-normal-*.woff2', '**/*-latin-ext-wght-normal-*.woff2'],
          // El manual (public/manual) es una página aparte con videos: ni se precarga
          // ni la intercepta la navegación de la app.
          globIgnores: ['manual/**', 'assets/bajo-demanda/**'],
          navigateFallback: '/index.html',
          // Las respuestas de Supabase nunca se guardan en caché del service worker:
          // los datos vienen siempre del servidor (o de la cola de feria en IndexedDB).
          navigateFallbackDenylist: [/^\/auth\//, /^\/rest\//, /^\/storage\//, /^\/manual(\/|$)/],
          // Contabilidad y Compras no se usan sin conexión: se guardan la primera vez
          // que se abren, no en la instalación (ahorra datos en el celular).
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/assets/bajo-demanda/'),
              handler: 'CacheFirst',
              options: { cacheName: 'secciones-bajo-demanda', expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 60 } },
            },
          ],
        },
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          // Lo de Contabilidad, Compras y el lector de XML va a su propia carpeta
          // para dejarlo fuera de la precarga de la PWA (ver workbox arriba).
          chunkFileNames: (fragmento) => {
            const id = fragmento.facadeModuleId ?? fragmento.moduleIds.at(-1) ?? ''
            return /\/src\/features\/(contabilidad|compras)\/|fast-xml-parser/.test(id)
              ? 'assets/bajo-demanda/[name]-[hash].js'
              : 'assets/[name]-[hash].js'
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  }
})
