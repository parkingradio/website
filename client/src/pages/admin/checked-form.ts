import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, FormEvent, MouseEvent, PointerEvent, ReactNode } from 'react'

// How the admin forms check their fields and send them (see "Forms" in docs/design/client/admin/layout.md).

// The groups in which the mouse, a finger or a pen was just pressed, until the press is a click, or the focus moves into
// the group.
const pressed = new WeakSet<Element>()

// The handlers of an element, e.g. a fieldset, that call `onLeave` once the focus leaves it and everything in it, rather
// than moving within it, e.g. from one of its inputs to another. Safari, and Firefox on macOS, don't focus a button or a
// checkbox that's clicked: pressing one moves the focus from where it was to the page, before the click, e.g. one that
// adds a field, which then gets the focus. So the focus going to the page while the group is pressed in isn't leaving
// it. A press that doesn't end in a click nor in the focus moving into the group, e.g. one released elsewhere, could
// keep the next time the focus goes to the page from counting as leaving it, which is rare enough not to matter.
export function leaving(onLeave: () => void) {
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button === 0) pressed.add(event.currentTarget)
    },
    onClick: (event: MouseEvent<HTMLElement>) => pressed.delete(event.currentTarget),
    onFocus: (event: FocusEvent<HTMLElement>) => pressed.delete(event.currentTarget),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      const group = event.currentTarget
      if (group.contains(event.relatedTarget)) return
      if (event.relatedTarget === null && pressed.delete(group)) return
      onLeave()
    },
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
