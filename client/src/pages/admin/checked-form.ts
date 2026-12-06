import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, FormEvent, ReactNode } from 'react'

// How the admin forms check their fields and send them (see "Forms" in docs/design/client/admin/layout.md).

// For each group whose focus went to the page, what stops waiting for where it goes next (see `leaving`).
const pending = new WeakMap<Element, () => void>()

// A blur handler that calls `onLeave` once the focus leaves the element and everything in it, rather than moving
// within it, e.g. from one of a fieldset's inputs to another. When the focus goes to the page instead, what comes next
// decides: the focus, or a click, elsewhere is leaving it, but not the focus coming back, nor a click in it. Safari, and
// Firefox on macOS, don't focus a button or a checkbox that's clicked, so clicking one in the group, e.g. one that adds a
// field, which then gets the focus, moves the focus to the page first. A click elsewhere calls `onLeave` once it's done:
// a state update during the click would undo its checking of a radio or a checkbox that React controls.
export function leaving(onLeave: () => void) {
  return (event: FocusEvent<HTMLElement>) => {
    const group = event.currentTarget
    if (group.contains(event.relatedTarget)) return
    if (event.relatedTarget !== null) return onLeave()
    pending.get(group)?.()
    const controller = new AbortController()
    const stop = () => {
      controller.abort()
      pending.delete(group)
    }
    const decide = (next: Event) => {
      if (!group.contains(next.target as Node)) {
        stop()
        if (next.type === 'click') setTimeout(onLeave)
        else onLeave()
      } else if (next.type === 'focusin') stop()
    }
    document.addEventListener('focusin', decide, { capture: true, signal: controller.signal })
    document.addEventListener('click', decide, { capture: true, signal: controller.signal })
    pending.set(group, stop)
  }
}

// The fields of `fields`, what a form that changes an item sends, that differ from `unchanged`, what it would have sent of
// the item as it was when the form opened, or null when none do (see "Forms" in docs/design/client/admin/layout.md).
// Undefined ones are never sent, and every other one is when `unchanged` isn't known. Compared as JSON: at worst, e.g.
// with keys in another order, a field that didn't change is sent.
export function changedFields<T extends object>(fields: T, unchanged: Partial<T> | undefined): Partial<T> | null {
  const changes = Object.entries(fields).filter(
    ([field, value]) => value !== undefined && (!unchanged || JSON.stringify(value) !== JSON.stringify(unchanged[field as keyof T])),
  )
  return changes.length > 0 ? (Object.fromEntries(changes) as Partial<T>) : null
}

// What a form that stays open after saving `changes` (e.g. when only its photo then fails) compares with next:
// `unchanged`, with the sent fields as `saved` (what it would send of the server's answer) has them, and the others as
// they were.
export function savedFields<T extends object>(unchanged: Partial<T> | undefined, changes: object, saved: Partial<T> | undefined): Partial<T> {
  return { ...unchanged, ...Object.fromEntries(Object.keys(changes).map((field) => [field, saved?.[field as keyof T]])) }
}

// A form whose fields say what's wrong with them (`errors`) once they've been left with something in them, or once the
// form is sent. `empty` says which fields have nothing in them: those it leaves out always have something, e.g. a photo,
// which only has errors once it's chosen. An empty field's error says that it's missing, which only shows once the form
// is sent, even once it's been left. Sending it with errors brings the first field to fix (the first marked
// aria-invalid) into focus, rather than calling `send`, which returns the error to show if sending failed. On success,
// whoever shows the form moves on from it. A search field left with what's typed but not picked has that error (see
// `unpicked`) in place of its own, and has something in it.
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
  // The errors of the search fields left with what's typed but not picked. Also kept in a ref, for `leave` when the field
  // is left in the same event, before a render.
  const [unpickedErrors, setUnpickedErrors] = useState<Partial<Record<Field, string>>>({})
  const unpickedNow = useRef(unpickedErrors)
  const allErrors = { ...errors, ...unpickedErrors }

  useEffect(() => {
    if (attempts > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [attempts])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (Object.keys(allErrors).length > 0) {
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
    shown: (field: Field) => (submitted || (left.has(field) && (!empty[field] || field in unpickedErrors)) ? allErrors[field] : undefined),
    // A handler that notes that `fields` have been left, e.g. those of a group that's left as a whole, but not those of
    // them that are empty.
    leave: (...fields: Field[]) => () =>
      setLeft((left) => new Set([...left, ...fields.filter((field) => !empty[field] || field in unpickedNow.current)])),
    // A handler for a search field of `field` that says it has `error` while it's left with what's typed but not picked
    // (see "Search fields" in docs/design/client/admin/layout.md), or null once that's over.
    unpicked: (field: Field) => (error: string | null) => {
      const next = { ...unpickedNow.current }
      if (error === null) delete next[field]
      else next[field] = error
      unpickedNow.current = next
      setUnpickedErrors(next)
    },
  }
}
