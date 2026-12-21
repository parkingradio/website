import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

// What says `error`, why an action failed, which is brought into view once the action does. Not when it's merely shown
// again, e.g. with its row once that's listed again, which would scroll the page away from what the team member is doing.
export function useBroughtIntoView<Shown extends HTMLElement>(error: ReactNode) {
  const shown = useRef<Shown>(null)
  const last = useRef(error)
  useLayoutEffect(() => {
    // jsdom has no scrollIntoView. In braces, since React would call what it returns, a promise in recent browsers.
    if (error !== last.current) {
      shown.current?.scrollIntoView?.({ block: 'nearest' })
    }
    last.current = error
  }, [error])
  return shown
}
