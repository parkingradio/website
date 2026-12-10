import { useCallback, useSyncExternalStore } from 'react'

// Whether the screen matches the media query `query`, e.g. "(max-width: 800px)", following it as it changes, e.g. as the
// window is resized. Without matchMedia, it doesn't.
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const media = window.matchMedia?.(query)
      media?.addEventListener('change', changed)
      return () => media?.removeEventListener('change', changed)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false)
}
