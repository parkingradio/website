import { useLayoutEffect, useRef, useState } from 'react'

// A form that a button opens, in place of something else, e.g. a feed's row, and which, once it's closed, saved or not,
// gives the focus back to the button (see `useFocusBack`).
export function useFormOpenedBy() {
  const [open, setOpen] = useState(false)
  const { button, close } = useFocusBack(open, () => setOpen(false))
  return { open, button, openForm: () => setOpen(true), close }
}

// Gives the focus back to `button` once the form it opened is no longer `open` after `close`, which calls `onClose`, e.g.
// when it's saved or cancelled, but not when it closes otherwise, e.g. because another form opened. It does so in a layout
// effect (see LoadedSession in sessions.tsx), since the form also closes once the server answers.
export function useFocusBack(open: boolean, onClose: () => void) {
  const closed = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!open && closed.current) button.current?.focus()
    closed.current = false
  }, [open])
  return {
    button,
    close: () => {
      closed.current = true
      onClose()
    },
  }
}
