import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

// What says `error`, why an action failed, which is brought into view once the action does. Not when it's merely shown
// again, e.g. with its row once that's listed again, which would scroll the page away from what the team member is doing.
export function useBroughtIntoView<Shown extends HTMLElement>(error: ReactNode) {
  const shown = useRef<Shown>(null)
  const last = useRef(error)
  useLayoutEffect(() => {
    if (error !== last.current) {
      const left = window.scrollX
      // jsdom has no scrollIntoView.
      shown.current?.scrollIntoView?.({ block: 'nearest' })
      // Only up or down: it would also move a page that's narrower than its list sideways.
      if (window.scrollX !== left) window.scrollTo({ left })
    }
    last.current = error
  }, [error])
  return shown
}
