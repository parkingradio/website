import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import type { FormEvent } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './button'

const tooltip = () => screen.getByRole('tooltip', { hidden: true })

// Taps `element` with a finger, or clicks it with a mouse, as browsers send it.
function tap(element: HTMLElement, pointerType: 'touch' | 'mouse' = 'touch') {
  fireEvent.pointerDown(element, { pointerType })
  fireEvent.click(element)
}

// Focuses `element` as the keyboard does, which jsdom doesn't tell from a click's focus for `:focus-visible`.
function keyboardFocus(element: HTMLElement) {
  const matches = element.matches.bind(element)
  vi.spyOn(element, 'matches').mockImplementation((selectors) => selectors === ':focus-visible' || matches(selectors))
  act(() => element.focus())
}

describe('Button', () => {
  it('is a plain button without a tooltip, which its ref gives', () => {
    const onClick = vi.fn()
    const ref = createRef<HTMLButtonElement>()
    const { rerender } = render(
      <Button ref={ref} onClick={onClick}>
        ajouter
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'ajouter' })
    expect(ref.current).toBe(button)
    expect(button).toHaveAttribute('type', 'button')
    expect(button).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)

    rerender(
      <Button onClick={onClick} disabled>
        ajouter
      </Button>,
    )
    expect(button).toBeDisabled()
  })

  it("is only greyed out, without a tooltip, when what's around it says why it can't be used", () => {
    const onClick = vi.fn()
    render(
      <Button unavailable onClick={onClick} disabled>
        enregistrer
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'enregistrer' })
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('describes the button with its tooltip, a sentence per line, kept apart', () => {
    render(<Button tip={['La session est annulée.', 'Elle n\'a pas de date.']}>⚠</Button>)
    const button = screen.getByRole('button')
    expect(button).toHaveAccessibleDescription("La session est annulée. Elle n'a pas de date.")
    expect(tooltip()).not.toBeVisible()
  })

  it('is described by what it is given, then by its tooltip', () => {
    const { rerender } = render(
      <>
        <p id="why">La page est réservée.</p>
        <Button aria-describedby="why" unavailable>
          enregistrer
        </Button>
      </>,
    )
    expect(screen.getByRole('button')).toHaveAccessibleDescription('La page est réservée.')

    rerender(
      <>
        <p id="why">La page est réservée.</p>
        <Button aria-describedby="why" unavailable="La session est annulée.">
          enregistrer
        </Button>
      </>,
    )
    expect(screen.getByRole('button')).toHaveAccessibleDescription('La session est annulée. La page est réservée.')
  })

  it('shows its tooltip while a mouse hovers it, or its tooltip, but not as a tap starts', () => {
    render(<Button tip="Pourquoi.">⚠</Button>)
    const anchor = screen.getByRole('button').parentElement!
    fireEvent.pointerEnter(anchor, { pointerType: 'touch' })
    expect(tooltip()).not.toBeVisible()

    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    expect(tooltip()).toBeVisible()
    fireEvent.pointerLeave(anchor, { pointerType: 'mouse' })
    expect(tooltip()).not.toBeVisible()
  })

  it("shows its tooltip while it has the keyboard's focus, but not a click's", () => {
    render(<Button tip="Pourquoi.">⚠</Button>)
    const button = screen.getByRole('button')
    act(() => button.focus())
    expect(tooltip()).not.toBeVisible()
    act(() => button.blur())

    keyboardFocus(button)
    expect(tooltip()).toBeVisible()
    act(() => button.blur())
    expect(tooltip()).not.toBeVisible()
  })

  it('hides its tooltip on Escape, even while it is hovered and focused', () => {
    render(<Button tip="Pourquoi.">⚠</Button>)
    const button = screen.getByRole('button')
    fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' })
    keyboardFocus(button)
    expect(tooltip()).toBeVisible()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(tooltip()).not.toBeVisible()
    expect(button).toHaveFocus()
  })

  it('shows its tooltip once tapped, with a finger or a pen, until it is tapped again, or something else is, doing nothing else', () => {
    const onClick = vi.fn()
    render(
      <>
        <Button tip="Pourquoi." onClick={onClick}>
          ⚠
        </Button>
        <p>ailleurs</p>
      </>,
    )
    const button = screen.getByRole('button')
    // As Chrome does, tapping focuses the button, but not as the keyboard does.
    act(() => button.focus())
    tap(button)
    expect(tooltip()).toBeVisible()
    expect(button).toHaveFocus()
    tap(button)
    expect(tooltip()).not.toBeVisible()

    fireEvent.pointerDown(button, { pointerType: 'pen' })
    fireEvent.click(button)
    expect(tooltip()).toBeVisible()
    fireEvent.pointerDown(screen.getByText('ailleurs'))
    expect(tooltip()).not.toBeVisible()
    expect(onClick).not.toHaveBeenCalled()
  })

  it("doesn't show its tooltip when it's clicked with a mouse, or with the keyboard, doing nothing else", () => {
    const onClick = vi.fn()
    render(
      <Button tip="Pourquoi." onClick={onClick}>
        ⚠
      </Button>,
    )
    const button = screen.getByRole('button')
    tap(button, 'mouse')
    expect(tooltip()).not.toBeVisible()
    // Enter or Space, without a pointer.
    fireEvent.click(button)
    expect(tooltip()).not.toBeVisible()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('hides its tooltip once the tooltip itself is tapped, but not as the tap starts', () => {
    render(<Button tip="Pourquoi.">⚠</Button>)
    const button = screen.getByRole('button')
    // Without the focus, which jsdom's events don't move, like Safari's taps.
    tap(button)
    // As the tap starts, it stays, so that the tap doesn't land on what's under it.
    fireEvent.pointerDown(tooltip(), { pointerType: 'touch' })
    expect(tooltip()).toBeVisible()
    fireEvent.click(tooltip())
    expect(tooltip()).not.toBeVisible()
  })

  it('hides its tooltip once the button loses the focus, as when something else is tapped in Chrome', () => {
    render(<Button tip="Pourquoi.">⚠</Button>)
    const button = screen.getByRole('button')
    act(() => button.focus())
    tap(button)
    expect(tooltip()).toBeVisible()
    act(() => button.blur())
    expect(tooltip()).not.toBeVisible()
  })

  it('stops listening to the page once it is gone, even while its tooltip shows', () => {
    const addEventListener = vi.spyOn(document, 'addEventListener')
    const { unmount } = render(<Button tip="Pourquoi.">⚠</Button>)
    tap(screen.getByRole('button'))
    const signals = addEventListener.mock.calls.flatMap(([, , options]) => (typeof options === 'object' && options.signal ? [options.signal] : []))
    expect(signals).not.toHaveLength(0)
    expect(signals.some((signal) => signal.aborted)).toBe(false)
    unmount()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
  })

  it("can't be used when it's unavailable, saying why, but keeps the focus, even while busy", () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <form onSubmit={onClick}>
        <Button type="submit" unavailable="La session est annulée." disabled onClick={onClick}>
          ajouter
        </Button>
      </form>,
    )
    const button = screen.getByRole('button', { name: 'ajouter' })
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('La session est annulée.')
    keyboardFocus(button)
    expect(button).toHaveFocus()
    expect(tooltip()).toBeVisible()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()

    // Once it can be used, it's the same button, which keeps the focus.
    rerender(
      <form onSubmit={(event) => event.preventDefault()}>
        <Button type="submit" unavailable={null} onClick={onClick}>
          ajouter
        </Button>
      </form>,
    )
    expect(button).toHaveFocus()
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button).not.toHaveAttribute('aria-describedby')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it("can't be used for a moment while it's busy, without a tooltip, but keeps the focus, even when it's disabled", () => {
    const onClick = vi.fn()
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault())
    const { rerender } = render(
      <Button type="submit" busy disabled onClick={onClick}>
        enregistrer
      </Button>,
      { wrapper: ({ children }) => <form onSubmit={onSubmit}>{children}</form> },
    )
    const button = screen.getByRole('button', { name: 'enregistrer' })
    // Only aria-disabled, rather than disabled.
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toHaveAttribute('aria-describedby')
    keyboardFocus(button)
    expect(button).toHaveFocus()
    tap(button)
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()

    // A rule that keeps it from being used still says why.
    rerender(
      <Button type="submit" busy unavailable="La session est annulée." onClick={onClick}>
        enregistrer
      </Button>,
    )
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('La session est annulée.')
    expect(tooltip()).toBeVisible()

    // Once it can be used, it's the same button, which keeps the focus.
    rerender(
      <Button type="submit" busy={false} onClick={onClick}>
        enregistrer
      </Button>,
    )
    expect(button).toHaveFocus()
    expect(button).not.toHaveAttribute('aria-disabled')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('places its tooltip under the button, within the page, or above it when there is no room below, as the page scrolls', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1024)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(768)
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
    const { rerender } = render(<Button tip="Pourquoi.">⚠</Button>)
    const button = screen.getByRole('button')
    const at = (top: number, left: number) => vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, 20, 20))

    at(100, 900)
    tap(button)
    expect(tooltip()).toHaveStyle({ top: '120px', left: '808px' })

    // Placed again when what it says changes, and so its size.
    width.mockReturnValue(300)
    rerender(<Button tip="Pourquoi, plus longuement.">⚠</Button>)
    expect(tooltip()).toHaveStyle({ top: '120px', left: '708px' })

    at(740, 10)
    fireEvent.scroll(window)
    expect(tooltip()).toHaveStyle({ top: '690px', left: '16px' })
  })
})
