import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from './button'
import { byWhom } from './describe'
import { FormActions } from './fields'
import { useFocusBack } from './use-form-opened-by'

// What team members note about an application or a session, which the server checks (see `notesBody` in
// server/src/api/schemas.ts): they change together.
export const NOTES_MAX_LENGTH = 2000

// An application or a session, with what team members note about it, and who last changed that, and when.
type Noted = { notes: string; notesUpdatedBy: string | null; notesUpdatedAt: string | null }

// What team members note about an item, for each other, under its status, in a light frame, and who last changed them,
// with « modifier » next to that, or only « ajouter une note » when there are none: either changes them in a field in
// the frame, while it's `open`, which `save` saves, returning the item as it's then saved, or why it couldn't be.
// Neither can be used for a reason that's `unavailable`, e.g. a resident's on a session that isn't theirs.
//
// They're shown as `loaded`, then as the last save left them, rather than from the page's item: the notes and the rest
// of it are saved on their own, and can be at the same time, e.g. a status while the notes are saved, so a response that
// arrives last doesn't put back the notes the other one changed.
export function Notes({
  loaded,
  unavailable = null,
  open,
  onOpen,
  onClose,
  save,
}: {
  loaded: Noted
  unavailable?: string | null
  open: boolean
  onOpen: () => void
  onClose: () => void
  save: (notes: string) => Promise<Noted | string>
}) {
  const [item, setItem] = useState(loaded)
  // The focus goes back to whichever button is shown once the field is saved or cancelled, « ajouter une note » becoming
  // « modifier » once there are notes, or the other way around, but not when another form of the page closes it.
  const { button, close } = useFocusBack(open, onClose)
  // What's typed in the field, while it's open.
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const edit = () => {
    setDraft(item.notes)
    setError(null)
    onOpen()
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (draft === item.notes) return close()
    setBusy(true)
    setError(null)
    const saved = await save(draft)
    setBusy(false)
    if (typeof saved === 'string') return setError(`Les notes n'ont pas pu être enregistrées : ${saved}`)
    setItem(saved)
    close()
  }

  if (open) {
    return (
      <div className="admin-notes">
        <form className="admin-form admin-form-wide" onSubmit={submit}>
          <textarea value={draft} rows={5} maxLength={NOTES_MAX_LENGTH} aria-label="Notes" ref={focusAtEnd} onChange={(event) => setDraft(event.target.value)} />
          <FormActions error={error} busy={busy} submitLabel="enregistrer" onCancel={close} />
        </form>
      </div>
    )
  }
  if (!item.notes) {
    return (
      <p className="admin-meta admin-notes-add">
        <Button ref={button} unavailable={unavailable} onClick={edit}>
          ajouter une note
        </Button>
      </p>
    )
  }
  return (
    <div className="admin-notes">
      <p className="admin-text">{item.notes}</p>
      <p className="admin-meta">
        {byWhom('Notes modifiées', item.notesUpdatedBy, item.notesUpdatedAt)}{' '}
        <Button ref={button} aria-label="modifier les notes" unavailable={unavailable} onClick={edit}>
          modifier
        </Button>
      </p>
    </div>
  )
}

// Gives `field` the focus, with the cursor at the end of its text, placed first so that browsers scroll the field to
// it. It's module-level so that, as a ref, it isn't called again on each render, moving the cursor back to the end.
function focusAtEnd(field: HTMLTextAreaElement | null) {
  if (!field) return
  field.setSelectionRange(field.value.length, field.value.length)
  field.focus()
}
