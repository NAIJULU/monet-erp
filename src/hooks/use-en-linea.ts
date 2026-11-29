import { onlineManager } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

/** true si el dispositivo tiene conexión (según el navegador). */
export function useEnLinea(): boolean {
  return useSyncExternalStore(
    (cb) => onlineManager.subscribe(cb),
    () => onlineManager.isOnline(),
    () => true,
  )
}
