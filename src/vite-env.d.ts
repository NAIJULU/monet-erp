/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_NEGOCIO_NOMBRE?: string
  readonly VITE_NEGOCIO_LEMA?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
