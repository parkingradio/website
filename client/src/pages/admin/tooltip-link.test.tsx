import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import { keyboardFocus } from '../../test-utils'
import { TooltipLink } from './tooltip-link'

const tooltip = () => screen.getByRole('tooltip', { hidden: true })

// A set's "→", on a page that leads to the set's.
function renderLink() {
  render(
    <MemoryRouter initialEntries={['/session']}>
      <Routes>
        <Route
          path="/session"
          element={
            <TooltipLink to="/set" aria-label="ouvrir : Set de Aurore" tip="Ouvrir le set">
              →
            </TooltipLink>
          }
        />
        <Route path="/set" element={<h1>Set de Aurore</h1>} />
      </Routes>
    </MemoryRouter>,
  )
  return screen.getByRole('link', { name: 'ouvrir : Set de Aurore' })
}

describe('TooltipLink', () => {
  it("is a link whose tooltip isn't its description, which its name already says", () => {
    const link = renderLink()
    expect(link).toHaveAttribute('href', '/set')
    expect(link).toHaveTextContent('→')
    expect(link).not.toHaveAccessibleDescription()
    expect(tooltip()).toHaveTextContent(/^Ouvrir le set$/)
    expect(tooltip()).toHaveAttribute('aria-hidden', 'true')
    expect(tooltip()).not.toBeVisible()
  })

  it('shows its tooltip while a mouse hovers it, or its tooltip, but not as a tap starts', () => {
    const anchor = renderLink().parentElement!
    fireEvent.pointerEnter(anchor, { pointerType: 'touch' })
    expect(tooltip()).not.toBeVisible()

    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    expect(tooltip()).toBeVisible()
    fireEvent.pointerLeave(anchor, { pointerType: 'mouse' })
    expect(tooltip()).not.toBeVisible()
  })

  it("shows its tooltip while it has the keyboard's focus, but not a click's, until Escape", () => {
    const link = renderLink()
    act(() => link.focus())
    expect(tooltip()).not.toBeVisible()
    act(() => link.blur())

    keyboardFocus(link)
    expect(tooltip()).toBeVisible()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(tooltip()).not.toBeVisible()
    expect(link).toHaveFocus()
  })

  it('only follows the link once tapped, without showing its tooltip', () => {
    const link = renderLink()
    fireEvent.pointerEnter(link.parentElement!, { pointerType: 'touch' })
    fireEvent.pointerDown(link, { pointerType: 'touch' })
    expect(tooltip()).not.toBeVisible()
    fireEvent.click(link)
    expect(screen.getByRole('heading', { name: 'Set de Aurore' })).toBeInTheDocument()
  })
})
