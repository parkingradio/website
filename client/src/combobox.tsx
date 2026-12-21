import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { matching } from './combobox-matching'
import { normalize } from './normalize'
import './combobox.css'

// `detail` is shown next to the label, e.g. a city's region. An `unavailable` option is shown greyed out, and can't be
// picked.
export type ComboboxOption = { key: string; label: string; detail?: string | null; unavailable?: boolean }
// The options that what's typed finds, in the order they're shown.
export type ComboboxFilter = (options: ComboboxOption[], query: string) => ComboboxOption[]

type ComboboxProps = {
  id: string
  options: ComboboxOption[]
  onBlur?: () => void
  // With `selected`: what the field says once it's left with what's typed but not picked, e.g. « Choisissez un pays dans
  // la liste. », or what it says for what's typed, and the option it names but that can't be picked, if any, which
  // `onUnpicked` is called with then, and with null once that's over, e.g. when an option is picked, or when the field
  // goes away.
  unpickedError?: string | ((typed: string, unavailable: ComboboxOption | undefined) => string)
  onUnpicked?: (error: string | null) => void
  invalid?: boolean
  // Says to screen readers that the field is mandatory (`aria-required`), without the browser's own validation.
  required?: boolean
  placeholder?: string
  disabled?: boolean
  maxLength?: number
  // Whether it takes the focus as it shows, with its list open, e.g. once a field folded behind a button is unfolded.
  opened?: boolean
} & (
  | {
      // The key of the option picked, or null while none is.
      selected: string | null
      // The label of the option picked when it isn't among `options`, e.g. a link given rather than picked among them,
      // which the field then shows, but doesn't list.
      selectedLabel?: string
      onSelect: (key: string) => void
      // In place of `matching`.
      filter?: ComboboxFilter
      // The option that what's typed stands for outright, if it's one, e.g. a link: it's then the only one found, and
      // leaving the field picks it, as it picks an option whose label is exactly what's typed. It can be one that isn't
      // among `options`, e.g. a link that's offered as itself, whose label the parent then gives as `selectedLabel` once
      // it's picked.
      typedOption?: (typed: string) => ComboboxOption | null
      text?: undefined
    }
  | {
      selected?: undefined
      selectedLabel?: undefined
      onSelect?: undefined
      filter?: undefined
      typedOption?: undefined
      // What's typed, which the parent keeps, and which picking an option replaces with its label.
      text: { value: string; onChange: (value: string) => void }
    }
)

// A text input with options under it.
//
// With `selected`, it's a search field (see "Search fields" in docs/design/client/admin/layout.md): it lists the options
// matching what's typed, or all of them once clicked, of which only one can be picked: what's typed is only a way of
// finding it. The option picked can be one that isn't listed (see `selectedLabel`): while nothing is typed, none is
// highlighted then, so that Enter doesn't pick another one in its place. Enter, a click, or Tab picks the option
// highlighted, except that Tab picks nothing while nothing is typed and the arrow keys haven't moved the highlight since
// the last keystroke. Leaving the field otherwise picks the option whose label is exactly what's typed, or the one it
// stands for (`typedOption`), if it can be picked. Failing that, what's typed stays, the field is invalid, and says
// `unpickedError` through `onUnpicked`, until an option is picked, Escape drops what's typed, or what's typed becomes
// what leaving the field would pick, or nothing. Leaving it with nothing typed keeps the option picked. Once an option
// is picked while the field keeps the focus, i.e. with Enter or a click, or shown again with Escape, its label is
// selected, so that typing looks for another one, rather than changes it, e.g. a link into another one.
//
// With `text`, what's typed is the answer, and the options are only suggestions for it, e.g. from a web service, shown
// while typing once there are some. Enter or Tab picks the one highlighted, if there's one. Leaving the field without
// picking one keeps what's typed.
//
// The option highlighted is the one that Enter picks, and both the arrow keys and the mouse move it.
export function Combobox({ id, options, onBlur, unpickedError = '', onUnpicked, invalid, required, placeholder, disabled, maxLength, opened, ...mode }: ComboboxProps) {
  const listId = useId()
  // Whether it's yet to open its list as it takes the focus, once it shows `opened`.
  const opening = useRef(opened)
  // With `selected`: what's typed, while looking for an option, or once the field is left without picking one. Null
  // otherwise, when the input shows the option picked. Also kept in a ref, for a blur that follows a change in the same
  // event, e.g. Tab picking an option, before a render.
  const [query, setQueryState] = useState<string | null>(null)
  const typed = useRef<string | null>(null)
  // Whether the options are shown: with `selected`, while looking for one; with `text`, since the last keystroke.
  const [shown, setShown] = useState(false)
  // With `selected`: whether the field was left with what's typed but not picked, and still has it, and what it said
  // then, if anything.
  const [unpicked, setUnpickedState] = useState(false)
  const reported = useRef<string | null>(null)
  const over = useEffectEvent(() => onUnpicked?.(null))
  // Whether the arrow keys moved the highlight since the last keystroke, for Tab.
  const arrowed = useRef(false)
  // The option that Enter picks. With `text`, none at first, so that Enter doesn't pick a suggestion by surprise.
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  // Whether the option that Enter picks has to be scrolled to once it's shown: it does when the keyboard moves it, but
  // not when the mouse does, since it's under the mouse already, and scrolling would move another option under it.
  const scrollToActive = useRef(false)
  // Where the mouse last moved over the options, to tell its moves from the events some browsers fire when the list or the
  // page scrolls under a mouse that stays still. Null once the effect below scrolls either: the next move then only says
  // where the mouse is, and the one after it highlights.
  const mouseAt = useRef<string | null>(null)

  const strict = mode.text === undefined
  const filter = mode.filter ?? matching
  const typedOption = mode.typedOption
  const find = useMemo<ComboboxFilter>(
    () => (options, query) => {
      const stood = typedOption?.(query)
      return stood ? [stood] : filter(options, query)
    },
    [filter, typedOption],
  )
  // A strict list says when nothing matches, while suggestions are only shown when there are some.
  const open = shown && (strict || options.length > 0)
  // Kept between renders, e.g. as the mouse moves over the options, since a `filter` can be costly, e.g. a fuzzy search
  // over hundreds of options. None while a strict list is hidden.
  const found = useMemo(() => (!strict ? options : query === null || !open ? [] : find(options, query)), [strict, open, query, find, options])
  const selectedLabel = options.find((option) => option.key === mode.selected)?.label ?? mode.selectedLabel ?? ''
  // The option highlighted, if there's one there: there isn't when nothing is found, or once the options change under it.
  const current = found[active] ? active : -1

  // With `selected`: whether the label of the option picked is to be selected once it's shown.
  const selectPicked = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (!selectPicked.current) return
    selectPicked.current = false
    const input = inputRef.current
    if (!input || document.activeElement !== input) return
    input.select()
    // Picking can move the field, e.g. when it adds to a list above it. jsdom has no scrollIntoView.
    input.scrollIntoView?.({ block: 'nearest' })
  })

  // Brings the list into view, with its field, then the option in it. After every render rather than when the option
  // changes, since typing can leave it at the same place while the options under it change.
  useEffect(() => {
    if (!scrollToActive.current) return
    scrollToActive.current = false
    mouseAt.current = null
    for (const element of [listRef.current, inputRef.current, listRef.current?.querySelector(`[data-index="${active}"]`)]) {
      element?.scrollIntoView?.({ block: 'nearest' })
    }
  })

  // A field that goes away while it has what's typed but not picked no longer does.
  useEffect(
    () => () => {
      if (reported.current !== null) over()
    },
    [],
  )

  const setQuery = (value: string | null) => {
    typed.current = value
    setQueryState(value)
  }

  const setUnpicked = (value: boolean) => {
    setUnpickedState(value)
    const left = typed.current ?? ''
    const error = !value ? null : typeof unpickedError === 'string' ? unpickedError : unpickedError(left, named(left))
    if (reported.current === error) return
    reported.current = error
    onUnpicked?.(error)
  }

  // The option that `typed` names, if any: the one it stands for, or else one whose label it is, one that can be picked
  // first.
  const named = (typed: string) => {
    const stood = typedOption?.(typed)
    if (stood) return stood
    const label = normalize(typed)
    const exact = options.filter((option) => normalize(option.label) === label)
    return exact.find((option) => !option.unavailable) ?? exact[0]
  }
  // The option that leaving the field with `left` typed picks, if any.
  const leavingPicks = (left: string) => {
    const option = named(left)
    return option && !option.unavailable ? option : undefined
  }

  // Moves the highlight, from the keyboard or as what's typed changes, and scrolls to it.
  const highlight = (index: number) => {
    scrollToActive.current = true
    setActive(index)
  }

  // Where the option picked is when every option is shown, i.e. while nothing is typed, the first one when none is
  // picked, or none when it isn't listed. Starting from it there, rather than from the first option, lets Enter keep it.
  const pickedIndex = () => (mode.selected === null ? 0 : options.findIndex((option) => option.key === mode.selected))

  const browse = () => {
    setQuery('')
    setShown(true)
    arrowed.current = false
    highlight(pickedIndex())
  }

  // Every option, or those for what's typed, once the field was left with it.
  const show = () => {
    if (query === null) return browse()
    setShown(true)
    highlight(0)
  }

  // Shows the option picked again, dropping what's typed, if anything.
  const close = () => {
    setQuery(null)
    setShown(false)
    setUnpicked(false)
  }

  const pick = (option: ComboboxOption | undefined) => {
    if (!option || option.unavailable) return
    if (mode.text) mode.text.onChange(option.label)
    else {
      mode.onSelect(option.key)
      selectPicked.current = true
    }
    close()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        // Every option, or the options for what's typed, if there are some.
        if (strict) show()
        else {
          highlight(active)
          setShown(true)
        }
      } else if (found.length > 0) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        arrowed.current = true
        // With none highlighted, the first one going down and the last one going up; otherwise the next one, around the
        // list.
        highlight(current < 0 ? (step > 0 ? 0 : found.length - 1) : (current + step + found.length) % found.length)
      }
    } else if (event.key === 'Enter' && open) {
      // Picks an option, or closes the suggestions, rather than sending the form. A strict list stays open when there's
      // none to pick, e.g. when nothing is found.
      event.preventDefault()
      if (found[current]) pick(found[current])
      else if (!strict) close()
    } else if (event.key === 'Tab' && open && (!strict || normalize(query ?? '') !== '' || arrowed.current)) {
      // Picks the option highlighted, then moves on.
      pick(found[current])
    } else if (event.key === 'Escape' && (open || query !== null)) {
      event.preventDefault()
      if (strict) selectPicked.current = true
      close()
    }
  }

  return (
    <div className="combobox">
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && current >= 0 ? `${listId}-${current}` : undefined}
        aria-invalid={invalid || unpicked || undefined}
        aria-required={required || undefined}
        // Its own suggestions are the only ones, rather than also the browser's.
        autoComplete="off"
        disabled={disabled}
        maxLength={maxLength}
        autoFocus={opened}
        // While browsing every option, the one picked is still shown.
        placeholder={query === '' && selectedLabel ? selectedLabel : placeholder}
        value={mode.text ? mode.text.value : (query ?? selectedLabel)}
        onChange={(event) => {
          arrowed.current = false
          if (mode.text) {
            mode.text.onChange(event.target.value)
            setShown(true)
            setActive(-1)
          } else {
            setQuery(event.target.value)
            setShown(true)
            highlight(normalize(event.target.value) ? 0 : pickedIndex())
            // Once it's left with what's typed but not picked, the error follows what's typed, and goes as soon as
            // leaving the field would pick an option, or keep the one picked, rather than only once it's left, e.g. for
            // a button under it, which would then move away from the pointer.
            if (unpicked) setUnpicked(normalize(event.target.value) !== '' && !leavingPicks(event.target.value))
          }
        }}
        onFocus={(event) => {
          if (strict) event.target.select()
          if (strict && opening.current) show()
          opening.current = false
        }}
        onClick={() => {
          if (strict && !open) show()
        }}
        onBlur={() => {
          const left = typed.current
          const exact = left === null ? undefined : leavingPicks(left)
          if (!strict || left === null || normalize(left) === '') close()
          else if (exact) pick(exact)
          else {
            setShown(false)
            setUnpicked(true)
          }
          onBlur?.()
        }}
        onKeyDown={onKeyDown}
      />
      {strict && (
        <svg className="combobox-caret" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="m2 4 4 4 4-4" />
        </svg>
      )}
      <ul className="combobox-list" id={listId} role="listbox" ref={listRef} hidden={!open}>
        {found.length === 0 && <li className="combobox-none">aucun résultat</li>}
        {found.map((option, index) => (
          <li
            key={option.key}
            id={`${listId}-${index}`}
            data-index={index}
            role="option"
            aria-selected={index === current}
            aria-disabled={option.unavailable || undefined}
            onMouseMove={(event) => {
              const at = `${event.screenX},${event.screenY}`
              const was = mouseAt.current
              mouseAt.current = at
              if (was !== null && at !== was && index !== active) setActive(index)
            }}
            // On mousedown rather than click, which comes after the input has lost the focus and closed the list.
            onMouseDown={(event) => {
              event.preventDefault()
              // The second press of a double click on the field, once the first one scrolled this option under the mouse.
              if (event.detail > 1) return
              pick(option)
            }}
          >
            <span>{option.label}</span>
            {option.detail && <span className="combobox-detail">{option.detail}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
