import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { Announcements } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Button } from './button'
import { closestVertically, nextPlaceCoordinates, withinList } from './sortable-places'
import type { SortableHandle } from './use-sortable'
import { GripIcon } from '../../grip-icon'

// Lists that are reordered by dragging their items by a handle, with a mouse, a finger or the keyboard, e.g. a set's
// performers (see "Reordering" in docs/design/client/admin/layout.md). Each item takes `useSortableItem`
// (use-sortable.ts), and has a `DragHandle`.

const INSTRUCTIONS = 'Espace ou Entrée pour saisir, flèches haut et bas pour déplacer, Espace ou Entrée pour déposer, Échap pour annuler.'
const MODIFIERS = [withinList]

// The list, e.g. an <ol> or a whole <table>, but not its <tbody>, since what screen readers read is rendered after it.
// The items, by their `ids` in their order, are named by `nameOf`, from their index, in what screen readers announce.
// `onMove` moves the item at `from` to `to`, once it's dropped there, and only if it's another place. While `disabled`,
// e.g. while the list is sent, its items can't be dragged. With `autoScroll`, for a list that can be longer than the
// screen, e.g. the radio's rotation, the page scrolls while an item is dragged near the top or the bottom of the screen.
export function SortableList({
  ids,
  nameOf,
  disabled = false,
  autoScroll = false,
  onMove,
  children,
}: {
  ids: string[]
  nameOf: (index: number) => string
  disabled?: boolean
  autoScroll?: boolean
  onMove: (from: number, to: number) => void
  children: ReactNode
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // Touch screens wait for the handle to be held for a moment, so that brushing it while scrolling does nothing (which
    // e2e/tests/drag.ts waits for too).
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: nextPlaceCoordinates }),
  )

  // dnd-kit says the item is over its own place as soon as it's picked up, which would cut what's announced then.
  const pickedUp = useRef(false)

  // Where the page was scrolled to when an item was dropped in another place, which is put back once the move is
  // rendered, if it changed meanwhile: WebKit, in a list within a container of container queries (e.g. the radio's
  // rotation, see `.rotation-frame` in admin.css), lays the page out shorter for a moment while the move is rendered, and
  // so scrolls it up, by as much as the item moved, when it's scrolled near its bottom.
  const scrollAtDrop = useRef<number | null>(null)
  useLayoutEffect(() => {
    const y = scrollAtDrop.current
    scrollAtDrop.current = null
    if (y !== null && window.scrollY !== y) window.scrollTo(window.scrollX, y)
  })
  // An item can leave the list while it's dragged, e.g. once the server answers for another change: nothing is said of
  // it, and it isn't moved.
  const listed = (...items: (string | number)[]) => items.every((id) => ids.includes(String(id)))
  const name = (id: string | number) => nameOf(ids.indexOf(String(id)))
  const place = (id: string | number) => `position ${ids.indexOf(String(id)) + 1} sur ${ids.length}`
  const announcements: Announcements = {
    onDragStart({ active }) {
      pickedUp.current = true
      if (listed(active.id)) return `Vous déplacez ${name(active.id)} en ${place(active.id)}.`
    },
    onDragOver({ active, over }) {
      if (!over || (pickedUp.current && over.id === active.id) || !listed(active.id, over.id)) return
      pickedUp.current = false
      return `${name(active.id)}\u00a0: ${place(over.id)}.`
    },
    onDragEnd({ active, over }) {
      if (!listed(active.id)) return
      if (over && over.id !== active.id && listed(over.id)) return `${name(active.id)} est maintenant en ${place(over.id)}.`
      return `${name(active.id)} reste en ${place(active.id)}.`
    },
    onDragCancel({ active }) {
      if (listed(active.id)) return `Déplacement annulé\u00a0: ${name(active.id)} reste en ${place(active.id)}.`
    },
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestVertically}
      modifiers={MODIFIERS}
      // Most lists are short, and don't need the page to scroll under the dragged item. The arrows still bring the place
      // it's moved to into view.
      autoScroll={autoScroll}
      accessibility={{ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }}
      onDragEnd={({ active, over }) => {
        const from = ids.indexOf(String(active.id))
        const to = over ? ids.indexOf(String(over.id)) : from
        if (from < 0 || to < 0 || from === to) return
        scrollAtDrop.current = window.scrollY
        onMove(from, to)
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

// The handle that drags its item, at its start, named by `label`, e.g. "réordonner Aurore". While its list can't be
// reordered, it's only aria-disabled, so that it keeps the focus, e.g. once its item is dropped and the move is saved
// (see "Controls that can't be used" in docs/design/client/admin/layout.md): dnd-kit then drops its listeners. One that
// can't be used for a reason, `unavailable`, which its list's `disabled` has to follow, says why (see button.tsx).
export function DragHandle({ handle: { ref, props, disabled }, label, unavailable }: { handle: SortableHandle; label: string; unavailable?: string | null }) {
  if (unavailable) {
    return (
      <Button className="admin-handle" aria-label={label} unavailable={unavailable}>
        <GripIcon />
      </Button>
    )
  }
  return (
    <button type="button" ref={ref} className="admin-handle" aria-label={label} aria-disabled={disabled || undefined} {...props}>
      <GripIcon />
    </button>
  )
}
