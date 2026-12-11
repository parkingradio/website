import { useId, useLayoutEffect, useRef } from 'react'
import type { ListedSet, SetValues } from '../../session-fields'
import { listedSet, newSetFormValues, setFormValues, shownSet } from '../../session-fields'
import { MISSING, describePerformanceTypes, genreNames, setDuration, setName, setTitle } from './describe'
import { Performers, SetLinks, SetsTooLong } from './set-cells'
import { SetFormWithChoices } from './set-form'
import type { TakeoverCollective } from './set-form'
import { DragHandle, SortableList } from './sortable'
import { arrayMove, useSortableItem } from './use-sortable'
import { Button } from './button'

// The sets listed in a new session's form, to be added with it, all at once (see "A new session's sets" in
// docs/design/client/admin/sessions.md): each one is changed in its form, or taken out of the list, without sending
// anything.

// The set whose form is open: a listed one, by its place in the list, or a new one.
export type OpenListedSet = { index: number | null }

// A key for each listed set, which stays the same while it's listed, whatever its place in the list, e.g. once a set
// before it is taken out of the list. A set that's changed is another one, with another key.
const keys = new WeakMap<ListedSet, number>()
let nextKey = 0
function keyOf(set: ListedSet): number {
  if (!keys.has(set)) keys.set(set, nextKey++)
  return keys.get(set)!
}

export function ListedSets({
  sets,
  durationMinutes,
  open,
  takeover,
  busy,
  onChange,
  onOpen,
}: {
  sets: ListedSet[]
  // How long the session lasts, as its form has it, or null while its times aren't valid.
  durationMinutes: number | null
  open: OpenListedSet | null
  // The collective the session's form has picked, for a takeover, whose artists the sets' forms offer first.
  takeover: TakeoverCollective | null
  // Whether the session is being sent, with its sets, which then can't be changed.
  busy: boolean
  onChange: (sets: ListedSet[]) => void
  onOpen: (open: OpenListedSet | null) => void
}) {
  const headingId = useId()
  // What gets the focus once a set is taken out of the list, since its × is gone: another set's ×, by its key, or the
  // heading of the sets, as on a session's page.
  const focusNext = useRef<number | 'heading' | null>(null)
  useLayoutEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === 'heading') document.getElementById(headingId)?.focus()
    else if (next !== null) document.querySelector<HTMLElement>(`[data-set="${next}"][data-action="remove"]`)?.focus()
  }, [sets, headingId])

  // In their order, which is the one they're added in.
  const rows = sets.map((set, index) => ({ index, key: keyOf(set), shown: shownSet(set) }))
  const remove = (index: number) => {
    // The focus goes to the next set's ×, or the previous one's, or else to the heading of the sets.
    const next = rows[index + 1] ?? rows[index - 1]
    focusNext.current = next?.key ?? 'heading'
    onChange(sets.filter((_, i) => i !== index))
    if (open?.index === index) onOpen(null)
    // The open form's set moves up in the list.
    else if (open?.index != null && open.index > index) onOpen({ ...open, index: open.index - 1 })
  }
  // Moves the set at `from` to `to`, where the open form's set stays open.
  const move = (from: number, to: number) => {
    const moved = arrayMove(sets, from, to)
    onChange(moved)
    if (open?.index != null) onOpen({ ...open, index: moved.indexOf(sets[open.index]) })
  }

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1}>
        Sets
      </h2>
      <div className="admin-toolbar">
        <Button busy={busy} onClick={() => onOpen({ index: null })}>
          ajouter un set
        </Button>
      </div>
      <SetsTooLong sets={sets} durationMinutes={durationMinutes} />
      {rows.length === 0 ? (
        <p className="admin-placeholder">Aucun set.</p>
      ) : (
        <SortableList
          ids={rows.map(({ key }) => String(key))}
          nameOf={(index) => `«\u00a0${setName(rows[index].shown)}\u00a0»`}
          disabled={busy}
          onMove={move}
        >
          <table className="admin-table admin-table-controls" aria-label="Sets">
            <thead>
              <tr>
                <th aria-label="Ordre" />
                <th>Durée</th>
                <th>Artistes</th>
                <th>Prestation</th>
                <th>Genres</th>
                <th>Liens</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ index, key, shown }) => (
                <ListedSetRow
                  key={key}
                  id={key}
                  set={shown}
                  busy={busy}
                  onEdit={() => onOpen({ index })}
                  onRemove={() => remove(index)}
                />
              ))}
            </tbody>
          </table>
        </SortableList>
      )}
      {open && (
        <SetFormWithChoices
          // Afresh for each set, but not when another one is taken out of the list.
          key={open.index === null ? 'new' : keyOf(sets[open.index])}
          title={open.index === null ? 'Nouveau set' : setTitle(sets[open.index])}
          initial={open.index === null ? newSetFormValues({ durationMinutes, sets }) : setFormValues(shownSet(sets[open.index]))}
          takeover={takeover && { kind: 'loaded', value: takeover }}
          setId={null}
          sessionId={null}
          submitLabel={open.index === null ? 'ajouter le set' : 'enregistrer'}
          onCancel={() => onOpen(null)}
          onSubmit={async (fields, form) => {
            const set = listedSet(fields, form)
            onChange(open.index === null ? [...sets, set] : sets.map((other, i) => (i === open.index ? set : other)))
            onOpen(null)
            return null
          }}
        />
      )}
    </section>
  )
}

// A listed set's row, which is dragged by its handle to reorder the sets.
function ListedSetRow({ id, set, busy, onEdit, onRemove }: { id: number; set: SetValues; busy: boolean; onEdit: () => void; onRemove: () => void }) {
  const { ref, style, dragging, handle } = useSortableItem(String(id))
  return (
    <tr ref={ref} style={style} data-dragging={dragging || undefined}>
      <td>
        <DragHandle handle={handle} label={`réordonner : ${setName(set)}`} />
      </td>
      <td className="admin-day">{setDuration(set)}</td>
      {/* Its links open in a new tab, so that the form isn't left. */}
      <td>{set.performers.length > 0 ? <Performers performers={set.performers} newTab /> : MISSING}</td>
      <td>{describePerformanceTypes(set)}</td>
      <td>{genreNames(set.genres)}</td>
      <td>
        <SetLinks set={set} newTab />
      </td>
      <td>
        <Button aria-label={`modifier : ${setName(set)}`} busy={busy} onClick={onEdit}>
          modifier
        </Button>{' '}
        <Button data-set={id} data-action="remove" aria-label={`retirer : ${setName(set)}`} busy={busy} onClick={onRemove}>
          ×
        </Button>
      </td>
    </tr>
  )
}
