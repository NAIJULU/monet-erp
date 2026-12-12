import '@/index.css'
import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { ConfiguracionFaltante } from '@/app/ConfiguracionFaltante'
import { queryClient } from '@/app/query-client'
import { router } from '@/app/router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import '@/lib/avisos'
import { configuracionCompleta } from '@/lib/supabase'

// TanStack Query arranca suponiendo conexión; en una feria sin señal no es así.
onlineManager.setOnline(navigator.onLine)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {configuracionCompleta ? (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster
            position="bottom-center"
            richColors={false}
            visibleToasts={1}
            duration={3500}
            offset={{ bottom: '1.5rem' }}
            mobileOffset={{ bottom: 'calc(5.5rem + env(safe-area-inset-bottom))' }}
          />
        </TooltipProvider>
      </QueryClientProvider>
    ) : (
      <ConfiguracionFaltante />
    )}
  </StrictMode>,
)
