import type { ReactNode, RefObject } from 'react'
import { revealFocused } from './reveal-focused'
import './scroll-fades.css'
import './list-filters.css'

// The filters that the public pages that list things share, Programmation and Archives: a search field, buttons that
// choose how the list is shown, and a row of buttons that each select a value, with how many things have it, e.g.
// Programmation's categories.

type SearchFieldProps = {
  value: string
  onChange: (value: string) => void
  // What the field says while it's empty, e.g. "artiste / événement", and what screen readers name it.
  placeholder: string
  label: string
  // The field, which gets the focus back once the button that clears it is clicked, since that button goes away then.
  inputRef: RefObject<HTMLInputElement | null>
}

// The search field, with a button that clears it, while it isn't empty.
export function SearchField({ value, onChange, placeholder, label, inputRef }: SearchFieldProps) {
  return (
    <div className="list-search">
      <input ref={inputRef} type="text" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label} />
      {value !== '' && (
        <button
          type="button"
          aria-label="effacer la recherche"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}

// The buttons that choose how the list is shown, e.g. its tabs, the one shown pressed.
export function ViewButtons<View extends string>({ views, view, onView }: { views: Record<View, string>; view: View; onView: (view: View) => void }) {
  return (
    <div className="view-buttons" role="group" aria-label="vue">
      {(Object.entries(views) as [View, string][]).map(([key, name]) => (
        <button key={key} type="button" aria-pressed={view === key} onClick={() => onView(key)}>
          {name}
        </button>
      ))}
    </div>
  )
}

type FilterButtonsProps<Key extends string> = {
  // What screen readers name the row, e.g. "catégories", and the page's own class for it, for its layout.
  label: string
  className: string
  // The values the row shows, in order, each with its name and how many things have it, and those selected.
  buttons: { key: Key; name: string; count: number }[]
  selected: ReadonlySet<Key>
  onToggle: (key: Key, count: number) => void
  // What comes after the buttons in the row, if anything, e.g. a button that shows more of them.
  more?: ReactNode
  // What "tout effacer" does, which unselects every value, and which the row shows while some are selected.
  onClear: () => void
}

// The row of buttons, then "tout effacer", outside of it, so that it stays in view when the row scrolls sideways on
// phones. Each button has its key in `data-key`, for the page to find it, e.g. to give it the focus.
export function FilterButtons<Key extends string>({ label, className, buttons, selected, onToggle, more, onClear }: FilterButtonsProps<Key>) {
  return (
    <div className={`filter-buttons ${className}`}>
      <div className="scroll-fades-x" role="group" aria-label={label} onFocus={revealFocused}>
        {buttons.map(({ key, name, count }) => (
          <button key={key} type="button" data-key={key} aria-pressed={selected.has(key)} onClick={() => onToggle(key, count)}>
            {name} <span className="count">{count}</span>
          </button>
        ))}
        {more}
      </div>
      {selected.size > 0 && (
        <button type="button" className="clear" onClick={onClear}>
          tout effacer <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  )
}
