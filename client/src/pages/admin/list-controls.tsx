import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigationType } from 'react-router'
import { Button } from './button'
import type { Sorting } from './list'

// The field that searches a list of the admin sections, the headers of the columns that sort it, and the buttons that
// filter it by status (see list.ts), or the buttons, or the dropdown, that change an entry's status, and précédente and
// suivante, on an entry's page, which go through the list it was opened from.

export function SearchField({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  return (
    <input
      type="search"
      className="admin-search"
      aria-label="Rechercher"
      placeholder="rechercher"
      value={query}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

// The header of a column that sorts the list, with an arrow when the list is sorted by it.
export function SortHeader<K extends string>({ column, sorting: { sort, sortBy }, children }: { column: K; sorting: Sorting<K>; children: ReactNode }) {
  const sorted = sort.column === column
  return (
    <th aria-sort={sorted ? (sort.descending ? 'descending' : 'ascending') : undefined}>
      <button type="button" className="admin-sort" onClick={() => sortBy(column)}>
        {children}
        <span aria-hidden="true">{sorted && (sort.descending ? ' ↓' : ' ↑')}</span>
      </button>
    </th>
  )
}

// Buttons that show only the entries with one of the `statuses`, in that order, or all of them (`all`, e.g. "toutes"),
// each with how many entries it shows (`count`). `labels` names each status, in the plural. They're named `label`, e.g.
// "Statut".
export function StatusFilters<S extends string>({
  label = 'Statut',
  all,
  statuses,
  labels,
  status,
  count,
  onChange,
}: {
  label?: string
  all: string
  statuses: readonly S[]
  labels: Record<S, string>
  status: S | null
  count: (status: S | null) => number
  onChange: (status: S | null) => void
}) {
  const filters: { status: S | null; label: string }[] = [{ status: null, label: all }, ...statuses.map((status) => ({ status, label: labels[status] }))]
  return (
    <div className="admin-filters" role="group" aria-label={label}>
      {filters.map((filter) => (
        <button key={filter.label} type="button" aria-pressed={status === filter.status} onClick={() => onChange(filter.status)}>
          {filter.label} ({count(filter.status)})
        </button>
      ))}
    </div>
  )
}

// Buttons that change a status to one of the `statuses`, each named by `labels`, where the current one is pressed, and
// is the only one that's black, even while another one is hovered, e.g. the one just clicked when saving it fails, or
// when a rule keeps it from being picked again. They're named `label`, e.g. "Statut". They're greyed out while `busy`,
// e.g. while a change is saved, and so are those that a rule keeps from being picked, saying why (`unavailable`, see
// button.tsx).
export function StatusButtons<S extends string>({
  label = 'Statut',
  statuses,
  labels,
  status,
  busy,
  unavailable,
  onChange,
}: {
  label?: string
  statuses: readonly S[]
  labels: Record<S, string>
  status: S
  busy: boolean
  unavailable?: (status: S) => string | null
  onChange: (status: S) => void
}) {
  return (
    <div className="admin-filters admin-status-buttons" role="group" aria-label={label}>
      {statuses.map((each) => (
        <Button key={each} aria-pressed={status === each} busy={busy} unavailable={unavailable?.(each)} onClick={() => onChange(each)}>
          {labels[each]}
        </Button>
      ))}
    </div>
  )
}

// A status, as a dropdown named `label` that changes it to another of the `statuses`, each named by `labels`, e.g. in a
// row of a list. It shows the one picked, and can't be used while it's saved, nor while `disabled`. One that a rule keeps
// from being used is greyed out, saying why (`unavailable`, see "Controls that can't be used" in
// docs/design/client/admin/layout.md). A select can't be: disabled, it loses the keyboard's focus, and only
// aria-disabled, it still opens. It's then a button that looks like one instead, and that screen readers read as one,
// by its label and its value, which keeps the focus and has a tooltip (see button.tsx). The one that a rule keeps from
// being picked, `greyedOut`, if any, is greyed out in its list.
export function StatusSelect<S extends string>({ unavailable, ...props }: SelectProps<S> & { unavailable?: string | null }) {
  if (!unavailable) return <Select {...props} />
  return (
    <Button className="admin-status-select" role="combobox" aria-expanded={false} aria-label={props.label} unavailable={unavailable}>
      {props.labels[props.status]}
    </Button>
  )
}

type SelectProps<S extends string> = {
  label: string
  statuses: readonly S[]
  labels: Record<S, string>
  status: S
  disabled?: boolean
  greyedOut?: S | null
  onChange: (status: S) => Promise<void>
}

function Select<S extends string>({ label, statuses, labels, status, disabled = false, greyedOut, onChange }: SelectProps<S>) {
  const [saving, setSaving] = useState<S | null>(null)
  const locked = disabled || saving !== null
  const select = useRef<HTMLSelectElement>(null)
  // Browsers take the focus away from a control once it's disabled, as it is while its status is saved, which would lose
  // the keyboard's place: it gets the focus back once it can be used again, if it had it when the status was picked and
  // no other control has taken it since.
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (locked || !refocus.current) return
    refocus.current = false
    if (nothingFocused()) select.current?.focus()
  }, [locked])
  return (
    <select
      ref={select}
      className="admin-status-select"
      aria-label={label}
      value={saving ?? status}
      disabled={locked}
      onChange={async (event) => {
        const picked = event.target.value as S
        refocus.current = document.activeElement === event.target
        setSaving(picked)
        await onChange(picked)
        setSaving(null)
      }}
    >
      {statuses.map((each) => (
        <option key={each} value={each} disabled={each === greyedOut}>
          {labels[each]}
        </option>
      ))}
    </select>
  )
}

// Précédente and suivante on the page of the entry whose id is `id`, through `listed`, its list, and where it is in it
// (see "Going through a list" in docs/design/client/admin/layout.md). Until the list is there, neither can be used, and
// when it can't be loaded, `failure` says so in their place. The first one's précédente and the last one's suivante are
// only greyed out, since its place next to them says why. Screen readers read that place as both links' description.
//
// The page is built afresh for each entry, so the link that was used is gone: the one it leads to is told which one it
// was, in the location's state, and gives the focus to its own once the list is there, or to the other one if it can't
// be used, so that going through the list with the keyboard takes one key each time. Only for a link that was followed,
// not when the browser goes back or forward to the page, or loads it again, nor once something else has the focus.
export function ListPager<T extends { id: string }>({
  id,
  listed,
  failure,
  path,
}: {
  id: string
  listed: T[] | undefined
  failure?: string
  path: (entry: T) => string
}) {
  const location = useLocation()
  const navigationType = useNavigationType()
  const placeId = useId()
  const links = useRef<Record<Arrow, HTMLAnchorElement | null>>({ previous: null, next: null })
  // The arrow that led here, used up once the list is there, whether the focus moved or not, so that no later render can
  // move the focus. The effect runs when the list comes, rather than on each render, which gives a new `listed`.
  const arrived = useRef(navigationType === 'PUSH' ? (location.state as PagerState | null)?.pager : undefined)
  const loaded = listed !== undefined
  useLayoutEffect(() => {
    const used = arrived.current
    if (!loaded || !used) return
    arrived.current = undefined
    if (nothingFocused()) (links.current[used] ?? links.current[OTHER[used]])?.focus({ preventScroll: true })
  }, [loaded])

  if (failure) {
    return (
      <p className="admin-error" role="alert">
        {failure}
      </p>
    )
  }
  const at = listed ? listed.findIndex((each) => each.id === id) : -1
  // A link to the entry before or after this one, or, without one, a button that can't be used.
  const link = (arrow: Arrow) => {
    const to = listed?.[arrow === 'next' ? at + 1 : at - 1]
    return to ? (
      <Link
        ref={(element) => {
          links.current[arrow] = element
        }}
        to={path(to)}
        state={{ pager: arrow } satisfies PagerState}
        className="admin-button"
        aria-describedby={placeId}
      >
        {ARROW_LABELS[arrow]}
      </Link>
    ) : (
      <Button disabled>{ARROW_LABELS[arrow]}</Button>
    )
  }
  return (
    <div className="admin-pager">
      {link('previous')}
      {listed && (
        <span>
          <span aria-hidden="true">
            {at + 1} / {listed.length}
          </span>
          <span id={placeId} className="visually-hidden">
            {at + 1} sur {listed.length}
          </span>
        </span>
      )}
      {link('next')}
    </div>
  )
}

type Arrow = 'previous' | 'next'
const ARROW_LABELS: Record<Arrow, string> = { previous: '← précédente', next: 'suivante →' }
const OTHER: Record<Arrow, Arrow> = { previous: 'next', next: 'previous' }
// What précédente and suivante tell the page they lead to.
type PagerState = { pager?: Arrow }

// Whether the focus is on no control, as when the one that had it was disabled or removed.
const nothingFocused = () => document.activeElement === null || document.activeElement === document.body
