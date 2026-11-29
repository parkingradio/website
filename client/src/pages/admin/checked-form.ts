import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, FormEvent, ReactNode } from 'react'

// How the admin forms check their fields and send them (see "Forms" in docs/design/client/admin/layout.md).

// A blur handler that calls `onLeave` once the focus leaves the element and everything in it, rather than moving
// within it, e.g. from one of a fieldset's inputs to another.
export function leaving(onLeave: () => void) {
  return (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) onLeave()
  }
}

// A form whose fields say what's wrong with them (`errors`) once they've been left with something in them, or once the
// form is sent. `empty` says which fields have nothing in them: those it leaves out always have something, e.g. a photo,
// which only has errors once it's chosen. An empty field's error says that it's missing, which only shows once the form
// is sent, even once it's been left. Sending it with errors brings the first field to fix (the first marked
// aria-invalid) into focus, rather than calling `send`, which returns the error to show if sending failed. On success,
// whoever shows the form moves on from it.
export function useCheckedForm<Field extends string>(
  errors: Partial<Record<Field, string>>,
  empty: Partial<Record<NoInfer<Field>, boolean>>,
  send: () => Promise<ReactNode | null>,
) {
  const form = useRef<HTMLFormElement>(null)
  // The fields that have been left with something in them, whose errors are shown while they still have something in
  // them. Once the form is sent, every error is.
  const [left, setLeft] = useState<Set<Field>>(new Set())
  const [submitted, setSubmitted] = useState(false)
  // Counts the attempts to send the form with errors, to bring the first field to fix into focus after each one.
  const [attempts, setAttempts] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ReactNode | null>(null)

  useEffect(() => {
    if (attempts > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [attempts])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (Object.keys(errors).length > 0) {
      setAttempts((attempts) => attempts + 1)
      return
    }
    setBusy(true)
    setError(null)
    const failure = await send()
    if (failure !== null) {
      setBusy(false)
      setError(failure)
    }
  }

  return {
    form,
    submit,
    busy,
    error,
    // Whether every error is shown, rather than only those of the fields that have been left.
    submitted,
    // What's wrong with `field`, once it's to be shown.
    shown: (field: Field) => (submitted || (left.has(field) && !empty[field]) ? errors[field] : undefined),
    // A handler that notes that `fields` have been left, e.g. those of a group that's left as a whole, but not those of
    // them that are empty.
    leave: (...fields: Field[]) => () => setLeft((left) => new Set([...left, ...fields.filter((field) => !empty[field])])),
  }
}
