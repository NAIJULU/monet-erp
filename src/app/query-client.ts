import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 2,
      refetchOnWindowFocus: true,
    },
    mutations: {
      // Nada de reintentos silenciosos en dinero o inventario: si falla, la
      // persona lo ve y decide reintentar.
      retry: 0,
    },
  },
})
