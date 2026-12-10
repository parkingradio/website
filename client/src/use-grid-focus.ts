import { useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent } from 'react'
import { addDays } from './quebec-time'

// How many days each arrow key moves by.
const MOVES: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

// A month's grid as one stop for the keyboard, e.g. in Calendrier and Programmation: its days' controls, each with the
// day as its `data-day`, where the arrows move between days, within `grid`. The stop is the day with the focus, or else
// the first of `preferred` that's in `grid`, which has to have one, e.g. the chosen day, then today, then the month's
// first day. A day can have other controls that share its stop, which the arrows move from as from the day, e.g. a
// "+", given its `stopProps` too.
export function useGridFocus(grid: string[], preferred: (string | null)[]) {
  const [focused, setFocused] = useState<string | null>(null)
  const table = useRef<HTMLTableElement>(null)
  const stop = focused ?? preferred.find((day) => day !== null && grid.includes(day))

  const onBlur = (event: FocusEvent) => {
    if (!table.current?.contains(event.relatedTarget as Node | null)) setFocused(null)
  }
  const onKeyDown = (event: KeyboardEvent, day: string) => {
    const by = MOVES[event.key]
    if (by === undefined) return
    event.preventDefault()
    // It stops at the grid's edges.
    table.current?.querySelector<HTMLElement>(`[data-day="${addDays(day, by)}"]`)?.focus()
  }
  const stopProps = (day: string) => ({
    tabIndex: day === stop ? 0 : -1,
    onFocus: () => setFocused(day),
    onKeyDown: (event: KeyboardEvent) => onKeyDown(event, day),
  })
  return { table, onBlur, stopProps }
}
