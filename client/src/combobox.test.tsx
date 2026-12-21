import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Combobox } from './combobox'
import type { ComboboxFilter, ComboboxOption } from './combobox'

const OPTIONS: ComboboxOption[] = [
  { key: 'a', label: 'Aurore' },
  { key: 'b', label: 'Brise' },
  { key: 'c', label: 'Cyan' },
  { key: 'd', label: 'Dora' },
  { key: 'e', label: 'Ubel' },
]

// A combobox where only an option can be picked, which says what was picked.
function Strict({
  options = OPTIONS,
  initial = null,
  label,
  filter,
  typedOption,
  unpickedError = 'Pas choisi.',
  onUnpicked,
}: {
  options?: ComboboxOption[]
  initial?: string | null
  // The label of the option picked when it isn't among the options.
  label?: (key: string) => string
  filter?: ComboboxFilter
  typedOption?: (typed: string) => ComboboxOption | null
  unpickedError?: string | ((typed: string, unavailable: ComboboxOption | undefined) => string)
  onUnpicked?: (error: string | null) => void
}) {
  const [selected, setSelected] = useState<string | null>(initial)
  return (
    <>
      <Combobox
        id="strict"
        options={options}
        selected={selected}
        selectedLabel={selected === null ? undefined : label?.(selected)}
        onSelect={setSelected}
        filter={filter}
        typedOption={typedOption}
        unpickedError={unpickedError}
        onUnpicked={onUnpicked}
      />
      <output>{selected}</output>
    </>
  )
}

// A combobox where what's typed is the answer, and the options are suggestions.
function Text() {
  const [value, setValue] = useState('')
  return (
    <>
      <Combobox id="text" options={OPTIONS} text={{ value, onChange: setValue }} />
      <output>{value}</output>
    </>
  )
}

const input = () => screen.getByRole('combobox')
const option = (name: string) => screen.getByRole('option', { name })
// What the highlighted option says, if one is.
const active = () => document.getElementById(input().getAttribute('aria-activedescendant') ?? '')?.textContent ?? null
const picked = () => screen.getByRole('status').textContent
// The mouse moving over an option, to somewhere it wasn't. It moves twice, since the first move can only say where it is.
let mouseX = 0
const hover = (name: string) => {
  for (let i = 0; i < 2; i++) fireEvent.mouseMove(option(name), { screenX: ++mouseX, screenY: 10 })
}
// What was scrolled into view, in order, since it was last asked.
const scrolledTo = () => {
  const { mock } = vi.mocked(Element.prototype.scrollIntoView)
  expect(mock.calls.every(([options]) => (options as ScrollIntoViewOptions).block === 'nearest')).toBe(true)
  const elements = [...mock.contexts]
  vi.mocked(Element.prototype.scrollIntoView).mockClear()
  return elements
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe('Combobox', () => {
  it('says to screen readers that it is mandatory only when it is required, without being invalid', () => {
    const { rerender } = render(<Combobox id="required" options={OPTIONS} selected={null} onSelect={() => {}} required />)
    expect(input()).toBeRequired()
    expect(input()).not.toBeInvalid()

    rerender(<Combobox id="required" options={OPTIONS} selected={null} onSelect={() => {}} />)
    expect(input()).not.toBeRequired()
  })

  it('highlights the option under the mouse, from which Enter and the arrow keys go on', () => {
    render(<Strict />)
    fireEvent.click(input())
    expect(active()).toBe('Aurore')

    hover('Cyan')
    expect(active()).toBe('Cyan')
    expect(option('Cyan')).toHaveAttribute('aria-selected', 'true')
    expect(option('Aurore')).toHaveAttribute('aria-selected', 'false')
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(active()).toBe('Dora')
    hover('Cyan')
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(picked()).toBe('c')
  })

  it('scrolls to the option the keyboard highlights, with the list and its field, but not to the one under the mouse', () => {
    render(<Strict />)
    fireEvent.click(input())
    scrolledTo()

    hover('Cyan')
    // Again over the same option, which doesn't change anything.
    hover('Cyan')
    expect(scrolledTo()).toEqual([])
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(scrolledTo()).toEqual([screen.getByRole('listbox'), input(), option('Dora')])
  })

  it('scrolls to the list, its field, then the option picked when the list opens', () => {
    render(<Strict initial="d" />)
    fireEvent.click(input())
    expect(active()).toBe('Dora')
    expect(scrolledTo()).toEqual([screen.getByRole('listbox'), input(), option('Dora')])
  })

  it('scrolls to the field once an option is picked, if it keeps the focus', () => {
    render(<Strict />)
    act(() => input().focus())
    fireEvent.change(input(), { target: { value: 'au' } })
    scrolledTo()
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(scrolledTo()).toEqual([input()])

    fireEvent.change(input(), { target: { value: 'dora' } })
    scrolledTo()
    act(() => input().blur())
    expect(picked()).toBe('d')
    expect(scrolledTo()).toEqual([])
  })

  it("doesn't highlight the option that opening the list puts under a mouse that stays still, until it moves", () => {
    render(<Strict />)
    for (const open of [() => fireEvent.click(input()), () => fireEvent.keyDown(input(), { key: 'ArrowDown' })]) {
      open()
      // What some browsers send as the page scrolls to the list, then the mouse's own move.
      fireEvent.mouseMove(option('Cyan'), { screenX: 5, screenY: 5 })
      fireEvent.mouseMove(option('Cyan'), { screenX: 5, screenY: 5 })
      expect(active()).toBe('Aurore')
      fireEvent.mouseMove(option('Cyan'), { screenX: 6, screenY: 5 })
      expect(active()).toBe('Cyan')
      fireEvent.keyDown(input(), { key: 'Escape' })
    }
  })

  it('keeps the option the keyboard highlights when the list scrolls another one under the mouse', () => {
    render(<Strict />)
    fireEvent.click(input())
    hover('Cyan')
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(active()).toBe('Dora')
    fireEvent.mouseMove(option('Aurore'), { screenX: 5, screenY: 5 })
    expect(active()).toBe('Dora')
  })

  it('picks nothing with the second press of a double click on the field, which can land on an option', () => {
    render(<Strict />)
    fireEvent.click(input())
    fireEvent.mouseDown(option('Cyan'), { detail: 2 })
    expect(picked()).toBe('')
    expect(input()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.mouseDown(option('Cyan'), { detail: 1 })
    expect(picked()).toBe('c')
  })

  it('picks nothing when the field is left after hovering an option', () => {
    render(<Strict />)
    fireEvent.click(input())
    hover('Cyan')
    fireEvent.blur(input())
    expect(picked()).toBe('')
    expect(input()).toHaveAttribute('aria-expanded', 'false')
  })

  it('with suggestions, picks nothing when the field is left after hovering one, and typing again forgets it', () => {
    render(<Text />)
    fireEvent.change(input(), { target: { value: 'r' } })
    expect(active()).toBeNull()
    hover('Aurore')
    expect(active()).toBe('Aurore')
    fireEvent.change(input(), { target: { value: 'ra' } })
    expect(active()).toBeNull()

    hover('Dora')
    fireEvent.blur(input())
    expect(picked()).toBe('ra')
  })

  it('goes around the list with the arrow keys', () => {
    render(<Strict />)
    fireEvent.click(input())
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(active()).toBe('Ubel')
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(active()).toBe('Aurore')
  })

  it('starts from the first option going down when the one highlighted is no longer there', () => {
    const { rerender } = render(<Strict />)
    fireEvent.click(input())
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(active()).toBe('Ubel')
    rerender(<Strict options={OPTIONS.slice(0, 3)} />)
    expect(active()).toBeNull()
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(active()).toBe('Aurore')
  })

  it('highlights the first option found, or none when nothing is found, when Enter picks nothing and keeps the list', () => {
    render(<Strict />)
    fireEvent.change(input(), { target: { value: 'b' } })
    // "Brise" first, since it starts with what's typed.
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Brise', 'Ubel'])
    expect(active()).toBe('Brise')

    fireEvent.change(input(), { target: { value: 'x' } })
    expect(screen.queryAllByRole('option')).toEqual([])
    expect(screen.getByRole('listbox')).toHaveTextContent(/^aucun résultat$/)
    expect(active()).toBeNull()
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(active()).toBeNull()
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(picked()).toBe('')
    expect(input()).toHaveAttribute('aria-expanded', 'true')
    expect(input()).toHaveValue('x')
  })

  it('matches what is typed whatever its ligatures, and picks the option whose label it is when the field is left', () => {
    const options = [
      { key: 'a', label: 'Les Sœurs Ondes' },
      { key: 'b', label: 'Lætitia' },
      { key: 'c', label: 'Soeur Marie' },
    ]
    render(<Strict options={options} />)
    fireEvent.change(input(), { target: { value: 'SŒUR' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Soeur Marie', 'Les Sœurs Ondes'])
    fireEvent.change(input(), { target: { value: 'laetitia' } })
    fireEvent.blur(input())
    expect(picked()).toBe('b')
  })

  it("shows an unavailable option, which can't be picked with the mouse, Enter, or by typing its label", () => {
    render(<Strict options={OPTIONS.map((option) => (option.key === 'b' ? { ...option, unavailable: true } : option))} initial="a" />)
    fireEvent.click(input())
    expect(option('Brise')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.mouseDown(option('Brise'))
    fireEvent.change(input(), { target: { value: 'bri' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    fireEvent.change(input(), { target: { value: 'Brise' } })
    fireEvent.keyDown(input(), { key: 'Tab' })
    fireEvent.blur(input())
    expect(picked()).toBe('a')
    expect(input()).toHaveValue('Brise')
    expect(input()).toHaveAttribute('aria-invalid', 'true')
  })

  it("shows the option picked that isn't among them, without listing it, or highlighting another one that Enter would pick", () => {
    // A link, e.g. "lien:z", stands for itself, shown by its label once it's picked.
    const typedOption = (typed: string): ComboboxOption | null => {
      const key = /^lien:(\w+)$/.exec(typed)?.[1]
      return key ? { key, label: `Lien ${key}` } : null
    }
    render(<Strict initial="z" label={(key) => `Lien ${key}`} typedOption={typedOption} />)
    expect(input()).toHaveValue('Lien z')
    fireEvent.click(input())
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(OPTIONS.map((option) => option.label))
    expect(input()).toHaveAttribute('placeholder', 'Lien z')
    expect(active()).toBe(null)
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(picked()).toBe('z')
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(active()).toBe('Aurore')
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(input()).toHaveValue('Lien z')

    fireEvent.change(input(), { target: { value: 'lien:y' } })
    fireEvent.blur(input())
    expect(picked()).toBe('y')
    expect(input()).toHaveValue('Lien y')
  })

  it('shows and picks the options its filter finds, in their order, rather than those whose label has what is typed', () => {
    // Those whose label has what's typed, whatever its case, the last first.
    const filter: ComboboxFilter = (options, query) => options.filter((option) => option.label.toLowerCase().includes(query)).reverse()
    render(<Strict filter={filter} />)
    // Without the filter, "Brise" would be first, since it starts with "b", and "Ubel" second.
    fireEvent.change(input(), { target: { value: 'b' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Ubel', 'Brise'])
    expect(active()).toBe('Ubel')
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(picked()).toBe('e')
  })

  it('finds only the option that what is typed stands for, if any, even one of its own, which leaving the field picks unless it is unavailable', () => {
    // A link, e.g. "lien:c", stands for the option of its key, or for itself when there's none, which "lien:b" can't be.
    const typedOption = (typed: string): ComboboxOption | null => {
      const key = /^lien:(\w+)$/.exec(typed)?.[1]
      if (!key) return null
      const found = OPTIONS.find((option) => option.key === key)
      return found ? { ...found, unavailable: key === 'b' } : { key, label: `Lien ${key}` }
    }
    // Naming the option that can't be picked, which what's typed stands for, or whose label it is.
    const unpickedError = (_typed: string, unavailable: ComboboxOption | undefined) => (unavailable ? `${unavailable.label} est pris.` : 'Pas choisi.')
    const onUnpicked = vi.fn()
    render(<Strict typedOption={typedOption} unpickedError={unpickedError} onUnpicked={onUnpicked} />)
    fireEvent.change(input(), { target: { value: 'lien:c' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Cyan'])
    fireEvent.blur(input())
    expect(picked()).toBe('c')
    fireEvent.change(input(), { target: { value: 'lien:z' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Lien z'])
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(picked()).toBe('z')
    // What's typed otherwise is searched as usual.
    fireEvent.change(input(), { target: { value: 'au' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Aurore'])

    // The error says what's typed stands for, once it's left, and changes with it.
    fireEvent.change(input(), { target: { value: 'lien:b' } })
    fireEvent.blur(input())
    expect(picked()).toBe('z')
    expect(onUnpicked).toHaveBeenLastCalledWith('Brise est pris.')
    fireEvent.change(input(), { target: { value: 'zz' } })
    fireEvent.blur(input())
    expect(onUnpicked).toHaveBeenLastCalledWith('Pas choisi.')
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(onUnpicked).toHaveBeenLastCalledWith(null)

    // Once it's said, the error follows what's typed, and goes as soon as leaving the field would pick an option, before
    // it's left, so that what's under the field doesn't move as it's left, e.g. for a button.
    fireEvent.change(input(), { target: { value: 'lien:b' } })
    fireEvent.blur(input())
    expect(onUnpicked).toHaveBeenLastCalledWith('Brise est pris.')
    fireEvent.change(input(), { target: { value: 'lien:' } })
    expect(onUnpicked).toHaveBeenLastCalledWith('Pas choisi.')
    expect(input()).toBeInvalid()
    fireEvent.change(input(), { target: { value: 'lien:d' } })
    expect(onUnpicked).toHaveBeenLastCalledWith(null)
    expect(input()).not.toBeInvalid()
    fireEvent.blur(input())
    expect(picked()).toBe('d')
  })

  describe('leaving it', () => {
    // Tab, as the browser sends it: the key, then the focus moving on.
    const tab = () => {
      fireEvent.keyDown(input(), { key: 'Tab' })
      fireEvent.blur(input())
    }

    it('with Tab picks the option highlighted once something is typed', () => {
      const onUnpicked = vi.fn()
      render(<Strict initial="a" onUnpicked={onUnpicked} />)
      fireEvent.change(input(), { target: { value: 'b' } })
      tab()
      expect(picked()).toBe('b')
      expect(input()).toHaveValue('Brise')
      expect(onUnpicked).not.toHaveBeenCalled()
    })

    it('with Tab picks nothing when the list was only opened, or what was typed erased, unless the arrow keys moved', () => {
      render(<Strict />)
      fireEvent.click(input())
      expect(active()).toBe('Aurore')
      tab()
      expect(picked()).toBe('')

      fireEvent.click(input())
      fireEvent.keyDown(input(), { key: 'ArrowDown' })
      fireEvent.change(input(), { target: { value: 'x' } })
      fireEvent.change(input(), { target: { value: '' } })
      tab()
      expect(picked()).toBe('')
      expect(input()).not.toHaveAttribute('aria-invalid')

      fireEvent.click(input())
      fireEvent.keyDown(input(), { key: 'ArrowDown' })
      tab()
      expect(picked()).toBe('b')
    })

    it('with Tab picks the suggestion highlighted, if one is', () => {
      render(<Text />)
      fireEvent.change(input(), { target: { value: 'r' } })
      fireEvent.keyDown(input(), { key: 'Tab' })
      expect(picked()).toBe('r')
      fireEvent.keyDown(input(), { key: 'ArrowDown' })
      fireEvent.keyDown(input(), { key: 'Tab' })
      expect(picked()).toBe('Aurore')
    })

    it("otherwise keeps what's typed but not picked, and says so until an option is picked or Escape drops it", () => {
      const onUnpicked = vi.fn()
      render(<Strict initial="a" onUnpicked={onUnpicked} />)
      fireEvent.change(input(), { target: { value: 'zz' } })
      fireEvent.blur(input())
      expect(picked()).toBe('a')
      expect(input()).toHaveValue('zz')
      expect(input()).toHaveAttribute('aria-expanded', 'false')
      expect(input()).toHaveAttribute('aria-invalid', 'true')
      expect(onUnpicked).toHaveBeenLastCalledWith('Pas choisi.')

      // Coming back lists what it finds again.
      fireEvent.click(input())
      expect(input()).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('listbox')).toHaveTextContent(/^aucun résultat$/)
      fireEvent.change(input(), { target: { value: 'cy' } })
      fireEvent.keyDown(input(), { key: 'Enter' })
      expect(picked()).toBe('c')
      expect(input()).not.toHaveAttribute('aria-invalid')
      expect(onUnpicked).toHaveBeenLastCalledWith(null)

      fireEvent.change(input(), { target: { value: 'zz' } })
      fireEvent.blur(input())
      expect(onUnpicked).toHaveBeenLastCalledWith('Pas choisi.')
      fireEvent.keyDown(input(), { key: 'Escape' })
      expect(input()).toHaveValue('Cyan')
      expect(onUnpicked).toHaveBeenLastCalledWith(null)
      expect(onUnpicked).toHaveBeenCalledTimes(4)
    })

    it("picks the option whose label is what's typed, and keeps the one picked when nothing is", () => {
      const onUnpicked = vi.fn()
      render(<Strict initial="a" onUnpicked={onUnpicked} />)
      fireEvent.change(input(), { target: { value: 'dora' } })
      fireEvent.blur(input())
      expect(picked()).toBe('d')
      fireEvent.change(input(), { target: { value: '' } })
      fireEvent.blur(input())
      expect(picked()).toBe('d')
      expect(input()).toHaveValue('Dora')
      expect(onUnpicked).not.toHaveBeenCalled()
    })

    it("says it's over when it goes away with what's typed but not picked", () => {
      const onUnpicked = vi.fn()
      const { unmount } = render(<Strict onUnpicked={onUnpicked} />)
      fireEvent.change(input(), { target: { value: 'zz' } })
      fireEvent.blur(input())
      unmount()
      expect(onUnpicked.mock.calls).toEqual([['Pas choisi.'], [null]])
    })
  })

  it('selects the label of the option Enter or a click picked, so that typing looks for another one', () => {
    render(<Strict />)
    act(() => input().focus())
    fireEvent.change(input(), { target: { value: 'au' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(input()).toHaveValue('Aurore')
    expect([(input() as HTMLInputElement).selectionStart, (input() as HTMLInputElement).selectionEnd]).toEqual([0, 6])

    fireEvent.change(input(), { target: { value: 'cy' } })
    fireEvent.mouseDown(option('Cyan'))
    expect(input()).toHaveValue('Cyan')
    expect([(input() as HTMLInputElement).selectionStart, (input() as HTMLInputElement).selectionEnd]).toEqual([0, 4])
  })

  it('selects the label of the option picked again once Escape drops what was typed, or closes the list', () => {
    const selection = () => [(input() as HTMLInputElement).selectionStart, (input() as HTMLInputElement).selectionEnd]
    render(<Strict initial="a" />)
    act(() => input().focus())
    fireEvent.change(input(), { target: { value: 'bri' } })
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(input()).toHaveValue('Aurore')
    expect(selection()).toEqual([0, 6])
    fireEvent.click(input())
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(input()).toHaveValue('Aurore')
    expect(selection()).toEqual([0, 6])
  })
})
