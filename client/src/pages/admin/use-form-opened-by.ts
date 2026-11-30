import { useLayoutEffect, useRef, useState } from 'react'

// A form that a button opens, in place of something else, e.g. a feed's row, and which, once it's closed, saved or not,
// gives the focus back to the button, in a layout effect (see LoadedSession in sessions.tsx), since it also closes once
// the server answers.
export function useFormOpenedBy() {
  const [open, setOpen] = useState(false)
  const closed = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!open && closed.current) button.current?.focus()
    closed.current = false
  }, [open])
  return {
    open,
    button,
    openForm: () => setOpen(true),
    close: () => {
      closed.current = true
      setOpen(false)
    },
  }
}
