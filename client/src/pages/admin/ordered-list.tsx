import { Fragment, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { DragHandle, SortableList } from './sortable'
import { arrayMove, useSortableItem } from './use-sortable'
import { Button } from './button'

// Picks, one per line, each of which can be removed: in order, e.g. a collective's artists or a set's performers, each
// of which can also be dragged to another place by its handle (see sortable.tsx), or in no order, e.g. a session's
// assignees.

type OrderedListProps<T> = {
  items: T[]
  // What tells items apart, e.g. as React's keys.
  keyOf: (item: T) => string
  // What's shown of an item, unless `text` is given, and the name its buttons say, e.g. "retirer Aurore", unless `name` is.
  label: (item: T) => string
  name?: (item: T) => string
  // What's shown in place of an item's label, if anything, e.g. a set of the radio's rotation, with its session.
  text?: (item: T) => ReactNode
  // What's shown before an item's label, from it and its index, if anything, e.g. when a set goes on air in the radio's
  // rotation.
  lead?: (item: T, index: number) => ReactNode
  // What's shown above an item, from it and its index, if anything, e.g. the day in the radio's rotation: an entry of the
  // list of its own, right above the item's box, which isn't part of the item. It stays where it is while an item is
  // dragged, and the places the item can be dropped in are the items' alone.
  before?: (item: T, index: number) => ReactNode
  onChange: (items: T[]) => void
  // The id of what gets the focus once the last item is removed, e.g. the field that adds one.
  nextFocus: string
  // While the list can't be changed for a moment, e.g. while it's sent.
  busy?: boolean
  // For a list that can be longer than the screen (see `SortableList`).
  autoScroll?: boolean
}

// What removes the item at an index of `items`, by calling `onChange` with the others, and the list to give the ref to,
// whose items have their key in `data-item`, and their × `data-action="remove"`. Once an item is removed, since its × is
// gone, the focus goes to the next item's ×, or else to the element whose id is `nextFocus`, e.g. the field that adds one.
function useRemoval<T, List extends HTMLElement>(items: T[], keyOf: (item: T) => string, onChange: (items: T[]) => void, nextFocus: string) {
  const list = useRef<List>(null)
  // What gets the focus once an item is removed: the next item's ×, by its key, or else `nextFocus`.
  const focusNext = useRef<{ key: string } | 'next' | null>(null)
  // A layout effect: for a click React runs a passive one in the same commit too, but not when the change follows a
  // request (see LoadedSession in sessions.tsx).
  useLayoutEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === 'next') document.getElementById(nextFocus)?.focus()
    else if (next) {
      const item = Array.from(list.current?.children ?? []).find((item) => (item as HTMLElement).dataset.item === next.key)
      item?.querySelector<HTMLElement>('[data-action="remove"]')?.focus()
    }
  }, [items, nextFocus])

  const remove = (index: number) => {
    const next = items[index + 1]
    focusNext.current = next ? { key: keyOf(next) } : 'next'
    onChange(items.filter((_, i) => i !== index))
  }
  return { list, remove }
}

type PickedListProps<T> = Pick<OrderedListProps<T>, 'items' | 'keyOf' | 'label' | 'onChange' | 'nextFocus'> & {
  // Why the items can't be removed, e.g. for a resident, or null when they can.
  unavailable?: string | null
}

// Picks in no order, in the order of `items`, each of which can be removed with its ×.
export function PickedList<T>({ items, keyOf, label, onChange, nextFocus, unavailable = null }: PickedListProps<T>) {
  const { list, remove } = useRemoval<T, HTMLUListElement>(items, keyOf, onChange, nextFocus)
  if (items.length === 0) return null
  return (
    <ul ref={list} className="admin-chosen admin-ordered">
      {items.map((item, index) => (
        <li key={keyOf(item)} data-item={keyOf(item)}>
          <div className="admin-ordered-item admin-picked-item">
            {label(item)}
            <Button data-action="remove" aria-label={`retirer ${label(item)}`} unavailable={unavailable} onClick={() => remove(index)}>
              ×
            </Button>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function OrderedList<T>({ items, keyOf, label, name = label, text, lead, before, onChange, nextFocus, busy = false, autoScroll }: OrderedListProps<T>) {
  const { list, remove } = useRemoval<T, HTMLOListElement>(items, keyOf, onChange, nextFocus)

  if (items.length === 0) return null
  const keys = items.map(keyOf)
  return (
    <SortableList
      ids={keys}
      nameOf={(index) => name(items[index])}
      disabled={busy}
      autoScroll={autoScroll}
      onMove={(from, to) => onChange(arrayMove(items, from, to))}
    >
      <ol ref={list} className="admin-chosen admin-ordered">
        {items.map((item, index) => {
          const shownBefore = before?.(item, index)
          return (
            // What's shown before the item comes first even when there's none, so that the item stays where it is among
            // the fragment's children, and isn't mounted again, losing the focus, when it comes or goes, e.g. a day once
            // a set is dropped.
            <Fragment key={keys[index]}>
              {shownBefore ? <li className="admin-ordered-before">{shownBefore}</li> : null}
              <OrderedItem
                id={keys[index]}
                number={index + 1}
                label={label(item)}
                name={name(item)}
                text={text?.(item)}
                lead={lead?.(item, index)}
                busy={busy}
                onRemove={() => remove(index)}
              />
            </Fragment>
          )
        })}
      </ol>
    </SortableList>
  )
}

type OrderedItemProps = {
  id: string
  number: number
  label: string
  name: string
  text: ReactNode
  lead: ReactNode
  busy: boolean
  onRemove: () => void
}

// The item, in its box, which is what's dragged and measured, without what's shown before it.
function OrderedItem({ id, number, label, name, text, lead, busy, onRemove }: OrderedItemProps) {
  const { ref, style, dragging, handle } = useSortableItem(id)
  return (
    <li ref={ref} style={style} data-item={id} data-dragging={dragging || undefined}>
      <div className="admin-ordered-item">
        <DragHandle handle={handle} label={`réordonner ${name}`} />
        <b>{number}</b>
        {lead}
        {text ? <div className="admin-ordered-text">{text}</div> : label}
        <Button data-action="remove" aria-label={`retirer ${name}`} busy={busy} onClick={onRemove}>
          ×
        </Button>
      </div>
    </li>
  )
}
